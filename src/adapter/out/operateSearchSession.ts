import axios, { AxiosInstance, AxiosPromise } from 'axios';
import { LosslessNumber, parse, stringify } from 'lossless-json';
import { TextDecoder, types } from 'node:util';
import { OperateConnection, operateUiRoot } from '../../domain/operateConnection';
import { anonymousHttp } from './anonymousHttp';
import { dispatchOperateRequest, OperateResponseType } from './operateApiDispatch';

type SearchOperation = 'search' | 'search_1' | 'search_2';
type ReadOperation = SearchOperation | 'search_4' | 'byKey' | 'byKey_4';
const fatalUtf8 = new TextDecoder('utf-8', { fatal: true });

export class OperateSearchSession {
    private constructor(private readonly http: AxiosInstance, private readonly basePath: string,
        private readonly token: string | undefined, readonly inconsistent: () => Error, private readonly retry: string,
        private readonly responseType: OperateResponseType) {}

    static async open(http: AxiosInstance, connection: OperateConnection, inconsistent: () => Error, retry: string,
        responseType: OperateResponseType = 'text'): Promise<OperateSearchSession> {
        let token: string | undefined;
        if (connection.noAuth !== true) {
            const form = new URLSearchParams({ grant_type: 'client_credentials', client_id: connection.clientId, client_secret: connection.clientSecret });
            if (connection.audience !== undefined) form.set('audience', connection.audience);
            const auth = asRecord(await request(() => http.post(connection.oAuthUrl, form.toString(), {
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 30000, maxRedirects: 0,
                responseType, transformResponse: [(value: unknown) => value],
            }), 'OAuth authentication', retry, responseType), invalidAccessToken);
            if (typeof auth.access_token !== 'string' || !/^[A-Za-z0-9\-._~+/]+=*$/.test(auth.access_token)) {
                throw invalidAccessToken();
            }
            token = auth.access_token;
        }
        return new OperateSearchSession(connection.noAuth === true ? anonymousHttp(http) : http,
            operateUiRoot(connection.operateUrl), token, inconsistent, retry, responseType);
    }

    async read(operationId: ReadOperation, operation: string, options: { body?: string; key?: string }): Promise<Record<string, unknown>> {
        return asRecord(await request(() => dispatchOperateRequest(this.http, this.basePath, this.token, {
            operationId, body: options.body, ...(options.key === undefined ? {} : { pathArguments: { key: options.key } }),
        }, this.responseType), operation, this.retry, this.responseType), this.inconsistent);
    }

    async search<T extends { key: string }>(operationId: SearchOperation, operation: string,
        filter: object, decode: (item: Record<string, unknown>) => T): Promise<T[]> {
        const items: T[] = [];
        let searchAfter: unknown[] | undefined;
        let previousKey = 0n;
        for (;;) {
            const body = stringify({ filter, size: 100, sort: [{ field: 'key', order: 'ASC' }], ...(searchAfter ? { searchAfter } : {}) })!;
            const page = await this.read(operationId, operation, { body });
            if (!Array.isArray(page.items)) throw this.inconsistent();
            if (!page.items.length) return items;
            for (const value of page.items) {
                const item = decode(asRecord(value, this.inconsistent));
                const key = BigInt(item.key);
                if (key <= previousKey) throw this.inconsistent();
                previousKey = key;
                items.push(item);
            }
            // The first cursor component is the explicit key sort. Its strict
            // progress also proves cursor progress; retain any tie-breakers verbatim.
            const cursor = page.sortValues;
            if (!Array.isArray(cursor) || !cursor.length ||
                !cursor.every((value) => typeof value === 'string' || value instanceof LosslessNumber || value === null) ||
                readOperateKey(cursor[0], this.inconsistent) !== previousKey.toString()) throw this.inconsistent();
            searchAfter = cursor;
        }
    }
}

async function request(send: () => AxiosPromise<unknown>, operation: string, retry: string, responseType: OperateResponseType): Promise<unknown> {
    let response;
    try {
        response = await send();
    } catch (error) {
        // Do not retain Axios causes: they can contain credentials and response bodies.
        throw requestFailure(operation, axios.isAxiosError(error) ? error.response?.status : undefined);
    }
    if (response.status !== 200) throw requestFailure(operation, response.status);
    const text = responseType === 'arraybuffer' ? decodeUtf8(response.data, operation, retry) : response.data;
    try {
        if (typeof text !== 'string') throw new Error();
        return parse(text);
    } catch { throw new Error(`${operation} returned malformed JSON. Retry the ${retry}.`); }
}

function decodeUtf8(data: unknown, operation: string, retry: string): string {
    try {
        if (!types.isUint8Array(data) && !types.isArrayBuffer(data)) throw new Error();
        return fatalUtf8.decode(data);
    } catch { throw new Error(`${operation} returned invalid UTF-8. Retry the ${retry}.`); }
}

function invalidAccessToken(): Error {
    return new Error('OAuth authentication returned an invalid access_token.');
}

function requestFailure(operation: string, status: number | undefined): Error {
    const http = status !== undefined && Number.isInteger(status) && status >= 100 && status <= 599 ? ` (HTTP ${status})` : '';
    return new Error(`${operation} failed${http}. Check profile endpoints, credentials, permissions, and connectivity.`);
}

export function asRecord(value: unknown, inconsistent: () => Error): Record<string, unknown> {
    if (value === null || typeof value !== 'object' || Array.isArray(value) || value instanceof LosslessNumber) throw inconsistent();
    return value as Record<string, unknown>;
}

export function readOperateKey(value: unknown, inconsistent: () => Error): string {
    const text = value instanceof LosslessNumber ? value.value : value;
    if (typeof text !== 'string' || !/^\d+$/.test(text)) throw inconsistent();
    const key = BigInt(text);
    if (key <= 0n || key > 9223372036854775807n) throw inconsistent();
    return key.toString();
}
