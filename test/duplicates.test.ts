import axios, { InternalAxiosRequestConfig, RawAxiosRequestConfig } from 'axios';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
    AxiosDuplicatesAdapter, ConsoleDuplicatesPresenter, createCamundaCli, DuplicatesUseCase, MonitorDefinition,
    MonitorInstance, Profile, runDefaultCamundaCli, ScopedVariables,
} from '../src';
import { variableSetSignature } from '../src/domain/duplicates';

const profile: Profile = { name: 'selected', baseUrl: 'unused', operateUrl: 'https://operate.example/cluster/v1///', noAuth: true };
const max = '9223372036854775807';
const first = '9007199254740993';
const second = '9007199254740994';
const third = '9007199254740995';
const definition = (key = '1', version = 1, tenantId?: string): MonitorDefinition =>
    ({ key, bpmnProcessId: 'orders', version, tenantId });
const instance = (key: string, deployed = definition()): MonitorInstance =>
    ({ key, bpmnProcessId: deployed.bpmnProcessId, processDefinitionKey: deployed.key, processVersion: deployed.version, tenantId: deployed.tenantId });
const scope = (variables: Record<string, string>, id?: string, type = 'SERVICE_TASK'): ScopedVariables =>
    ({ ...(id === undefined ? {} : { element: { id, type } }), variables: Object.entries(variables).map(([name, value]) => ({ name, value })) });

describe('duplicates grouping', () => {
    test('emits one row per exact match set, never compares across versions or tenants, and skips singleton definitions', async () => {
        const v1 = definition('1', 1, 'a');
        const v2 = definition('2', 2, 'a');
        const otherTenant = definition('3', 1, 'b');
        const singleton = definition('4', 3, 'a');
        const instances = [instance(max, v1), instance('30', v1), instance(second, v1), instance('8', v1), instance(first, v1),
            instance('2', v2), instance('3', v2), instance('4', otherTenant), instance('5', otherTenant), instance('6', singleton)];
        const readScopedVariables = jest.fn(async ({ key }: MonitorInstance) => {
            if ([max, first, second].includes(key)) return [];
            if (['8', '30', '2', '4'].includes(key)) return [scope({ x: '1' })];
            return [scope({ x: key })];
        });
        const discover = jest.fn().mockResolvedValue({ definitions: [otherTenant, v2, singleton, v1], instances });
        const open = jest.fn().mockResolvedValue({ discover, readScopedVariables });
        const showDuplicates = jest.fn();
        const getProfile = jest.fn(() => profile);
        await new DuplicatesUseCase({ getProfile }, { open }, { showDuplicates }).findDuplicates({ profile: ' selected ' });
        expect(getProfile.mock.calls).toEqual([['selected']]);
        expect(open.mock.calls).toEqual([[{ operateUrl: 'https://operate.example/cluster/v1', noAuth: true }]]);
        expect(discover).toHaveBeenCalledTimes(1);
        expect(readScopedVariables.mock.calls.map(([item]) => item.key).sort()).toEqual(instances.filter((item) => item.key !== '6').map((item) => item.key).sort());
        expect(showDuplicates.mock.calls).toEqual([[[{ bpmnProcessId: 'orders', version: 1, tenantId: 'a', instanceKeys: ['8', '30'] },
            { bpmnProcessId: 'orders', version: 1, tenantId: 'a', instanceKeys: [first, second, max] }], 'https://operate.example/cluster']]);
    });

    test.each([{ instances: [] }, { instances: [instance(first)] }])('reports no matches without fetching singleton/absent data (%j)', async ({ instances }) => {
        const readScopedVariables = jest.fn();
        const writeLine = jest.fn();
        const useCase = new DuplicatesUseCase({ getProfile: () => profile }, { open: async () => ({
            discover: async () => ({ definitions: [definition()], instances }),
            readScopedVariables,
        }) }, new ConsoleDuplicatesPresenter(writeLine));
        await useCase.findDuplicates({ profile: 'selected' });
        expect(readScopedVariables).not.toHaveBeenCalled();
        expect(writeLine.mock.calls).toEqual([['No duplicate ACTIVE process instances found.']]);
    });

    test.each([{ processDefinitionKey: '2' }, { processVersion: 2 }, { bpmnProcessId: 'foreign' }, { tenantId: 'foreign' }])(
        'rejects inconsistent discovery %j before variable reads or report', async (override) => {
            const discover = jest.fn().mockResolvedValue({ definitions: [definition()],
                instances: [instance('1'), instance('2'), { ...instance('3'), ...override }] });
            const readScopedVariables = jest.fn();
            const showDuplicates = jest.fn();
            const useCase = new DuplicatesUseCase({ getProfile: () => profile },
                { open: async () => ({ discover, readScopedVariables }) }, { showDuplicates });
            await expect(useCase.findDuplicates({ profile: 'selected' })).rejects.toThrow('inconsistent');
            expect(readScopedVariables).not.toHaveBeenCalled();
            expect(showDuplicates).not.toHaveBeenCalled();
        },
    );

    test('redacts malformed values and does not print an already identified group', async () => {
        const readScopedVariables = jest.fn()
            .mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce([scope({ sensitiveName: '"sensitive-value" !' })]);
        const showDuplicates = jest.fn();
        const useCase = new DuplicatesUseCase({ getProfile: () => profile }, { open: async () => ({
            discover: async () => ({ definitions: [definition(), definition('2', 2)],
                instances: [instance('3'), instance('4'), instance('5', definition('2', 2)), instance('6', definition('2', 2))] }),
            readScopedVariables,
        }) }, { showDuplicates });
        const result = useCase.findDuplicates({ profile: 'selected' });
        await expect(result).rejects.toThrow('invalid variable JSON');
        await expect(result).rejects.not.toThrow('sensitive');
        await expect(result).rejects.not.toHaveProperty('cause');
        expect(showDuplicates).not.toHaveBeenCalled();
    });

    test.each(['', ' \t ', 'unknown', 'selected'])('rejects invalid profile or missing auth before discovery (%j)', async (name) => {
        const getProfile = jest.fn(() => name === 'selected' ? { ...profile, noAuth: undefined } : undefined);
        const open = jest.fn();
        const showDuplicates = jest.fn();
        await expect(new DuplicatesUseCase({ getProfile }, { open }, { showDuplicates })
            .findDuplicates({ profile: name })).rejects.toThrow(/nonblank|does not exist|oAuthUrl/);
        expect(open).not.toHaveBeenCalled();
        expect(showDuplicates).not.toHaveBeenCalled();
    });
});

describe('scoped, exact JSON equality', () => {
    test('ignores object/variable/scope order and number spelling without treating marker-like keys specially', () => {
        const a = '{"value":"123","isLosslessNumber":true,"__proto__":{"b":[-0,1.0,123e99999],"a":9007199254740993},"toJSON":null}';
        const b = ' { "toJSON":null, "__proto__":{"a":900719925474099300e-2,"b":[0e10,1e0,1.23e100001]}, "isLosslessNumber":true,"value":"123" } ';
        const repeatedScopeA = scope({ x: '1', y: 'true' }, 'task');
        const repeatedScopeB = scope({ x: '2' }, 'task');
        expect(variableSetSignature([scope({ data: a, x: 'null' }), repeatedScopeA, repeatedScopeB]))
            .toBe(variableSetSignature([repeatedScopeB, scope({ x: 'null', data: b }), scope({ y: 'true', x: '1e0' }, 'task')]));
        expect(variableSetSignature([scope({ data: a })])).not.toBe(variableSetSignature([scope({ data: '123' })]));
    });

    test.each([
        [[], [scope({ x: 'null' })]],
        [[scope({ x: 'null' })], [scope({ X: 'null' })]],
        [[scope({ x: '1' })], [scope({ x: '"1"' })]],
        [[scope({ x: '[1,2]' })], [scope({ x: '[2,1]' })]],
        [[scope({ x: '{"n":9007199254740995}' })], [scope({ x: '{"n":9007199254740996}' })]],
        [[scope({ x: '-0.00001' })], [scope({ x: '0.00001' })]],
        [[scope({ x: '1' })], [scope({ x: '1' }, 'task')]],
        [[scope({ x: '1' }, 'task')], [scope({ x: '1' }, 'elsewhere')]],
        [[scope({ x: '1' }, 'task')], [scope({ x: '1' }, 'task', 'MULTI_INSTANCE_BODY')]],
        [[scope({ x: '1' }, 'task')], [scope({ x: '1' }, 'task'), scope({ x: '1' }, 'task')]],
        [[scope({ x: '1', y: '2' }, 'task'), scope({ x: '3', y: '4' }, 'task')],
            [scope({ x: '1', y: '4' }, 'task'), scope({ x: '3', y: '2' }, 'task')]],
    ] as [ScopedVariables[], ScopedVariables[]][])('keeps different signatures separate (%j versus %j)', (a, b) => {
        expect(variableSetSignature(a)).not.toBe(variableSetSignature(b));
    });

    test('rejects ambiguous duplicate names in a single scope', () => {
        const variable = { name: 'sensitiveName', value: '"sensitive-value"' };
        expect(() => variableSetSignature([{ variables: [variable, variable] }])).toThrow('inconsistent');
        expect(() => variableSetSignature([{ variables: [variable, variable] }])).not.toThrow('sensitive');
    });
});

const emptyPage = '{"items":[],"total":10000}';

function page(items: unknown[], cursor: string): string {
    return `{"items":${JSON.stringify(items)},"sortValues":${cursor},"total":10000}`;
}

function variable(key: string, owner: string, scopeKey = owner, overrides: Record<string, unknown> = {}) {
    return { key, processInstanceKey: owner, scopeKey, name: 'localName', value: '{"privateDemo":9007199254740993}', truncated: false, ...overrides };
}

function activePage(keys: string[]): string {
    return page(keys.map((key) => ({ ...instance(key), state: 'ACTIVE' })), `[${keys[keys.length - 1]}]`);
}

const byteResponse = (data: string) => ({ status: 200, data: Buffer.from(data) });

function flowNode(key: string, processInstanceKey: string, overrides: Record<string, unknown> = {}) {
    return { key, processInstanceKey, processDefinitionKey: '1', flowNodeId: 'task', type: 'SERVICE_TASK', state: 'ACTIVE', ...overrides };
}

describe('duplicates CLI and Operate', () => {
    test.each(['SERVICE_TASK', 'AD_HOC_SUB_PROCESS'])('groups distinct ACTIVE %s scopes regardless of closed histories', async (type) => {
        const x = { name: 'x', value: '"sensitive-value"' };
        const data = [
            page([definition()], '[1]'), emptyPage, activePage([first, second, third]), emptyPage,
            page([variable('31', first, '101', x), variable('32', first, '102', { ...x, value: '1' })], '[32]'), emptyPage,
            JSON.stringify(flowNode('101', first, { type })),
            JSON.stringify(flowNode('102', first, { type, state: 'COMPLETED' })),
            page([variable('33', second, '103', x), variable('34', second, '104', { ...x, value: '2' })], '[34]'), emptyPage,
            JSON.stringify(flowNode('103', second, { type })),
            JSON.stringify(flowNode('104', second, { type, state: 'TERMINATED' })),
            page([variable('35', third, '105', x)], '[35]'), emptyPage,
            JSON.stringify(flowNode('105', third, { type, state: 'COMPLETED' })),
        ];
        const send = jest.fn();
        for (const body of data) send.mockResolvedValueOnce(byteResponse(body));
        const writeLine = jest.fn();
        const adapter = new AxiosDuplicatesAdapter(axios.create({ adapter: send }));
        await new DuplicatesUseCase({ getProfile: () => profile }, adapter, new ConsoleDuplicatesPresenter(writeLine, () => false))
            .findDuplicates({ profile: 'selected' });
        expect(send).toHaveBeenCalledTimes(data.length);
        const printed: string = writeLine.mock.calls[0][0];
        expect(printed.match(/\/processes\/\d+/g)).toEqual([`/processes/${first}`, `/processes/${second}`]);
        expect(printed).not.toContain('sensitive-value');
        expect(printed).not.toContain('\u001b');
    });

    test.each(['COMPLETED', 'TERMINATED'])('skips vanished truncated detail for a cached %s pre-migration scope', async (state) => {
        const send = jest.fn(async (config: InternalAxiosRequestConfig) => {
            const { url, data } = config;
            let body = emptyPage;
            if (url?.endsWith('/variables/search') && !String(data).includes('searchAfter')) {
                body = page([variable('31', first), variable('32', first, '101', { truncated: true }),
                    variable('33', first, '101', { name: 'other', truncated: true })], '[33]');
            } else if (url?.endsWith('/flownode-instances/101')) {
                body = JSON.stringify(flowNode('101', first, { state, processDefinitionKey: '99', flowNodeId: undefined, type: undefined }));
            } else if (url?.includes('/variables/') && !url.endsWith('/search')) {
                return { config, headers: {}, status: 404, statusText: 'Not Found', data: Buffer.from('dummy-sensitive-body') };
            }
            return { config, headers: {}, status: 200, statusText: 'OK', data: Buffer.from(body) };
        });
        const session = await new AxiosDuplicatesAdapter(axios.create({ adapter: send }))
            .open({ operateUrl: 'http://operate.example/proxy', noAuth: true });
        await expect(session.readScopedVariables(instance(first))).resolves
            .toEqual([scope({ localName: '{"privateDemo":9007199254740993}' })]);
        expect(send.mock.calls.map(([{ url }]) => new URL(url!).pathname)).toEqual([
            '/proxy/v1/variables/search', '/proxy/v1/variables/search', '/proxy/v1/flownode-instances/101',
        ]);
    });

    test.each([
        ['https://v1', 'https://v1/v1', 'https://v1'],
        ['https://v1/', 'https://v1/v1', 'https://v1'],
        ['https://v1/v1', 'https://v1/v1', 'https://v1'],
        ['https://operate.example/proxy//v1///', 'https://operate.example/proxy//v1', 'https://operate.example/proxy/'],
    ])('preserves the Operate origin and proxy segments for %s', async (operateUrl, api, ui) => {
        const responses = [page([definition()], '[1]'), emptyPage, activePage([first, second]), emptyPage, emptyPage, emptyPage];
        const send = jest.fn(async (config: InternalAxiosRequestConfig) => {
            const text = responses.shift()!;
            const data = config.responseType === 'arraybuffer' ? Buffer.from(text) : text;
            return { status: 200, statusText: 'OK', headers: {}, config, data };
        });
        const adapter = new AxiosDuplicatesAdapter(axios.create({ adapter: send }));
        const writeLine = jest.fn();
        await new DuplicatesUseCase({ getProfile: () => ({ ...profile, operateUrl }) }, adapter, new ConsoleDuplicatesPresenter(writeLine, () => false))
            .findDuplicates({ profile: 'selected' });
        expect({
            apiRequests: send.mock.calls.map(([request]) => request.url),
            links: writeLine.mock.calls[0][0].match(/\S+\/processes\/\d+/g),
        }).toEqual({
            apiRequests: ['process-definitions', 'process-definitions', 'process-instances', 'process-instances', 'variables', 'variables']
                .map((resource) => `${api}/${resource}/search`),
            links: [first, second].map((key) => `${ui}/processes/${key}`),
        });
    });

    test.each(['valid', 'variable search', 'variable detail', 'scope detail'] as const)(
        'strictly decodes UTF-8 before comparing values (%s)', async (stage) => {
            const value = '"sensitive � text"';
            const thirdVariable = variable('33', third, stage === 'scope detail' ? '101' : third, { value });
            const responses: (string | Buffer)[] = [
                page([definition()], '[1]'), emptyPage, activePage([first, second, third]), emptyPage,
                page([variable('31', first, first, { value })], '[31]'), emptyPage,
                page([variable('32', second, second, { value })], '[32]'), emptyPage,
            ];
            function invalidUtf8(text: string): Buffer {
                const [before, after] = text.split('�');
                return Buffer.concat([Buffer.from(before), Buffer.from([0xff]), Buffer.from(after)]);
            }
            if (stage === 'variable detail') {
                responses.push(page([{ ...thirdVariable, truncated: true, value: 'truncated' }], '[33]'), emptyPage,
                    invalidUtf8(JSON.stringify(thirdVariable)));
            } else if (stage === 'scope detail') {
                responses.push(page([thirdVariable], '[33]'), emptyPage, invalidUtf8(JSON.stringify({
                    ...flowNode('101', third), flowNodeId: 'sensitive � task',
                })));
            } else {
                const thirdPage = page([thirdVariable], '[33]');
                responses.push(stage === 'variable search' ? invalidUtf8(thirdPage) : thirdPage, emptyPage);
            }
            const server = createServer((_request, response) => {
                const data = responses.shift();
                response.writeHead(data === undefined ? 500 : 200, { 'Content-Type': 'application/json' }).end(data);
            });
            await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
            const operateUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
            const showDuplicates = jest.fn();
            try {
                const useCase = new DuplicatesUseCase({ getProfile: () => ({ ...profile, operateUrl }) }, new AxiosDuplicatesAdapter(), { showDuplicates });
                const result = useCase.findDuplicates({ profile: 'selected' });
                if (stage === 'valid') {
                    await result;
                    expect(showDuplicates).toHaveBeenCalledWith([expect.objectContaining({ instanceKeys: [first, second, third] })], operateUrl);
                } else {
                    await expect(result).rejects.toThrow(new RegExp(`${stage}.*UTF-8`));
                    await expect(result).rejects.not.toThrow('sensitive');
                    await expect(result).rejects.not.toHaveProperty('cause');
                    expect(showDuplicates).not.toHaveBeenCalled();
                }
            } finally { await new Promise<void>((resolve) => server.close(() => resolve())); }
        },
    );

    test.each([
        [[], 'commander.missingMandatoryOptionValue'],
        [['--profile', ' \t '], 'commander.invalidArgument'],
        [['--profile', 'selected', '--json'], 'commander.unknownOption'],
    ])('enforces only a required nonblank --profile (%j)', async (options, code) => {
        const findDuplicates = jest.fn();
        const cli = createCamundaCli({ duplicatesInPort: { findDuplicates } });
        cli.commands.find((command) => command.name() === 'duplicates')!.exitOverride().configureOutput({ writeErr: () => undefined });
        await expect(cli.parseAsync(['duplicates', ...options], { from: 'user' })).rejects.toMatchObject({ code });
        expect(findDuplicates).not.toHaveBeenCalled();
    });

    test.each([false, true])('bootstrap reads all pages and referenced scopes with noAuth=%s', async (noAuth) => {
        const home = await mkdtemp(path.join(tmpdir(), 'duplicates-'));
        const v1 = definition('1', 1, 'tenant');
        const v2 = definition('2', 2, 'tenant');
        const node = (key: string, owner: string) => flowNode(key, owner, { processDefinitionKey: v1.key, tenantId: v1.tenantId });
        const active = (key: string, deployed: MonitorDefinition, incident = false) => ({ ...instance(key, deployed), state: 'ACTIVE', incident });
        const fullRoot = (key: string, owner: string) => variable(key, owner, owner, { name: 'rootName', value: '1.0' });
        const firstRoot = fullRoot('31', first);
        const discovery = [
            ['/process-definitions/search', page([v1], '[1,1]')],
            ['/process-definitions/search', page([v2], '[2]')],
            ['/process-definitions/search', emptyPage],
            ['/process-instances/search', page([active(first, v1, true)], `[${first},"tie",${max}]`).replace(`"key":"${first}"`, `"key":${first}`)],
            ['/process-instances/search', page([active(second, v1), active(third, v1), active(max, v2)], `["${max}"]`)],
            ['/process-instances/search', emptyPage],
        ];
        const data = [
            ['/variables/search', page([variable('30', first, '101')], '[30]')],
            ['/variables/search', page([{ ...firstRoot, truncated: true, value: 'truncated privateDemo' }], '[31]')],
            ['/variables/search', emptyPage],
            ['/flownode-instances/101', JSON.stringify(node('101', first))],
            ['/variables/31', JSON.stringify(firstRoot)],
            ...[second, third].flatMap((key, index) => {
                const localKey = String(102 + index);
                const rootVariable = fullRoot('32', key);
                // Root and local order differs from the first instance.
                return [
                    ['/variables/search', page([rootVariable, variable('33', key, localKey)], '[33]')],
                    ['/variables/search', emptyPage],
                    [`/flownode-instances/${localKey}`, JSON.stringify(node(localKey, key))],
                ];
            }),
        ];
        const expected = [...(noAuth ? [] : [['/token', '{"access_token":"dummy-loopback"}']]),
            ...[...discovery, ...data].map(([route, payload]) => [`/proxy/cluster/v1${route}`, payload])];
        const requests: { route?: string; method?: string; auth?: string; body: string }[] = [];
        const server = createServer(async (request, response) => {
            let body = '';
            for await (const chunk of request) body += String(chunk);
            const route = request.url;
            const payload = expected[requests.length]?.[1];
            requests.push({ route, method: request.method, auth: request.headers.authorization, body });
            response.writeHead(payload === undefined ? 500 : 200).end(payload);
        });
        await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
        const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
        const writeLine = jest.fn();
        const writeDiagnostic = jest.fn();
        const options = { homeDirectory: home, workingDirectory: home, writeLine, writeDiagnostic };
        const args = ['node', 'cli', 'duplicates', '--profile', 'selected'];
        try {
            await expect(runDefaultCamundaCli(args, options)).rejects.toThrow('does not exist');
            expect(writeLine).not.toHaveBeenCalled();
            expect(writeDiagnostic).toHaveBeenCalledWith('Please add a profile with the add profile command.');
            expect(requests).toHaveLength(0);
            await mkdir(path.join(home, '.lmoesle-camunda-cli'));
            await writeFile(path.join(home, '.lmoesle-camunda-cli/profiles.json'), JSON.stringify({ profiles: [{
                ...profile, noAuth, operateUrl: `${origin}/proxy/cluster/v1///`, oAuthUrl: `${origin}/token`,
                clientId: 'dummy-client', clientSecret: 'dummy-secret', audience: 'gateway', operateAudience: 'operate-only',
            }] }));
            await runDefaultCamundaCli(args, options);
            expect(requests.map(({ route }) => route)).toEqual(expected.map(([route]) => route));
            const operate = requests.slice(noAuth ? 0 : 1);
            if (!noAuth) {
                expect(Object.fromEntries(new URLSearchParams(requests[0].body))).toEqual({
                    grant_type: 'client_credentials', client_id: 'dummy-client', client_secret: 'dummy-secret', audience: 'operate-only',
                });
            }
            expect(operate.map(({ auth }) => auth)).toEqual(Array(operate.length).fill(noAuth ? undefined : 'Bearer dummy-loopback'));
            for (const { route, method } of operate) expect(method).toBe(route!.endsWith('/search') ? 'POST' : 'GET');
            expect(JSON.parse(operate[3].body).filter).toEqual({ state: 'ACTIVE' });
            expect(operate[4].body).toContain(`"searchAfter":[${first},"tie",${max}]`);
            expect(operate[5].body).toContain(`"searchAfter":["${max}"]`);
            expect(operate.filter(({ route, body }) => route!.endsWith('/variables/search') && !body.includes('searchAfter'))
                .map(({ body }) => body.match(/"processInstanceKey":(\d+)/)?.[1])).toEqual([first, second, third]);
            expect(operate[7].body).toContain('"searchAfter":[30]');
            expect(writeLine).toHaveBeenCalledTimes(1);
            const printed = writeLine.mock.calls[0][0];
            expect(printed.split('\n')).toHaveLength(2);
            expect(printed).toMatch(/orders\s+\|\s+1\s+\|\s+tenant\s+\|\s+3\s+\|/);
            expect(printed.match(/http\S+/g)).toEqual([first, second, third].map((key) => `${origin}/proxy/cluster/processes/${key}`));
            expect(printed).not.toMatch(/privateDemo|rootName|localName|dummy-secret|\x1b/); // eslint-disable-line no-control-regex
        } finally {
            await new Promise<void>((resolve) => server.close(() => resolve()));
            await rm(home, { recursive: true, force: true });
        }
    });

    test.each([
        { key: '100' }, { processInstanceKey: '100' }, { processDefinitionKey: '100' }, { tenantId: 'foreign' },
        { flowNodeId: '' }, { flowNodeId: undefined }, { type: 'PROCESS' }, { type: undefined },
        { state: undefined }, { state: null }, { state: 'UNKNOWN' },
        { state: 'COMPLETED', processInstanceKey: '100' }, { state: 'TERMINATED', key: '100' },
        { state: 'COMPLETED', tenantId: 'foreign' },
    ])('rejects corrupt local scope identity %j', async (override) => {
        const send = jest.fn()
            .mockResolvedValueOnce(byteResponse(page([variable('30', first, '101')], '[30]')))
            .mockResolvedValueOnce(byteResponse(emptyPage))
            .mockResolvedValueOnce(byteResponse(JSON.stringify(flowNode('101', first, override))));
        const adapter = new AxiosDuplicatesAdapter(axios.create({ adapter: send }));
        const session = await adapter.open({ operateUrl: 'http://operate.example/proxy', noAuth: true });
        await expect(session.readScopedVariables(instance(first))).rejects.toThrow('inconsistent');
    });

    test('one request per distinct referenced node and never fetches a node for the root', async () => {
        const send = jest.fn()
            .mockResolvedValueOnce(byteResponse(page([variable('30', first, '101'), variable('31', first, '101', { name: 'two' }),
                variable('32', first)], '[32]')))
            .mockResolvedValueOnce(byteResponse(emptyPage))
            .mockResolvedValueOnce(byteResponse(JSON.stringify(flowNode('101', first, { processDefinitionKey: undefined }))));
        const session = await new AxiosDuplicatesAdapter(axios.create({ adapter: send }))
            .open({ operateUrl: 'http://operate.example/proxy', noAuth: true });
        const scopes = await session.readScopedVariables(instance(first));
        expect(scopes.map(({ element, variables }) => [element?.id, variables.map(({ name }) => name)]))
            .toEqual([['task', ['localName', 'two']], [undefined, ['localName']]]);
        expect(send.mock.calls.map(([request]: [RawAxiosRequestConfig]) => request.url)).toEqual([
            'http://operate.example/proxy/v1/variables/search', 'http://operate.example/proxy/v1/variables/search',
            'http://operate.example/proxy/v1/flownode-instances/101',
        ]);
    });

    test.each(['scope detail', 'variable detail'])('redacts unreadable %s and aborts publication', async (failure) => {
        const send = jest.fn()
            .mockResolvedValueOnce(byteResponse(page([definition()], '[1]')))
            .mockResolvedValueOnce(byteResponse(emptyPage))
            .mockResolvedValueOnce(byteResponse(activePage([first, second])))
            .mockResolvedValueOnce(byteResponse(emptyPage))
            .mockResolvedValueOnce(byteResponse(emptyPage))
            .mockResolvedValueOnce(byteResponse(page([variable('31', second, '101', { truncated: failure === 'variable detail' })], '[31]')))
            .mockResolvedValueOnce(byteResponse(emptyPage));
        if (failure === 'variable detail') send.mockResolvedValueOnce(byteResponse(JSON.stringify(flowNode('101', second))));
        send.mockRejectedValueOnce({ isAxiosError: true, response: { status: 404, data: 'privateDemo' }, config: { secret: 'privateDemo' } });
        const showDuplicates = jest.fn();
        const adapter = new AxiosDuplicatesAdapter(axios.create({ adapter: send }));
        const result = new DuplicatesUseCase({ getProfile: () => profile }, adapter, { showDuplicates }).findDuplicates({ profile: 'selected' });
        await expect(result).rejects.toThrow(`${failure} failed (HTTP 404)`);
        await expect(result).rejects.not.toThrow('privateDemo');
        await expect(result).rejects.not.toHaveProperty('cause');
        expect(showDuplicates).not.toHaveBeenCalled();
    });
});

describe('duplicate report terminal formatting', () => {
    const root = 'https://region.operate.camunda.io/cluster/prefix';
    const groups = [{ bpmnProcessId: 'p\u001b\\\n', tenantId: 'tenant\u009c\u202e', version: 1, instanceKeys: [first, max] }];

    test.each([[true, 'xterm'], [true, 'dumb'], [false, 'xterm']])('terminal TTY=%s TERM=%s', (tty, term) => {
        const isTTY = Object.getOwnPropertyDescriptor(process.stdout, 'isTTY');
        const originalTerm = process.env.TERM;
        Object.defineProperty(process.stdout, 'isTTY', { value: tty, configurable: true });
        process.env.TERM = term;
        try {
            const writeLine = jest.fn();
            const presenter = new ConsoleDuplicatesPresenter(writeLine);
            presenter.showDuplicates(groups, root);
            const printed: string = writeLine.mock.calls[0][0];
            expect(printed).toContain('p\\u001b\\\\u000a');
            expect(printed).toContain('tenant\\u009c\\u202e');
            const urls = groups[0].instanceKeys.map((key) => `${root}/processes/${key}`);
            if (tty && term !== 'dumb') {
                expect(printed.split(' | ').pop()).toBe(urls.map((url, index) =>
                    `\u001b]8;;${url}\u001b\\${groups[0].instanceKeys[index]}\u001b]8;;\u001b\\`).join('  '));
            } else {
                expect(printed.split(' | ').pop()).toBe(urls.join('  '));
                expect(printed).not.toContain('\u001b');
            }
            presenter.showDuplicates([], root);
            expect(writeLine).toHaveBeenLastCalledWith('No duplicate ACTIVE process instances found.');
        } finally {
            if (isTTY) Object.defineProperty(process.stdout, 'isTTY', isTTY);
            else Reflect.deleteProperty(process.stdout, 'isTTY');
            if (originalTerm === undefined) delete process.env.TERM;
            else process.env.TERM = originalTerm;
        }
    });
});
