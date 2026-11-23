declare module 'yemot-router2' {
  import { RequestHandler } from 'express';

  export interface YemotMessage {
    type: 'text' | 'file' | 'digits' | 'number';
    data: string;
  }

  export interface YemotCall {
    phone: string;
    callId: string;
    did: string;
    realDid: string;
    extension: string;
    query: Record<string, string>;
    id_list_message: (
      messages: YemotMessage[],
      options?: { prependToNextAction?: boolean }
    ) => Promise<void>;
    read: (
      messages: YemotMessage[],
      mode?: 'tap' | 'record' | 'stt',
      options?: Record<string, unknown>
    ) => Promise<string>;
    hangup: () => Promise<void>;
    go_to_folder: (folder: string) => Promise<void>;
  }

  export interface YemotRouterInstance extends RequestHandler {
    get: (path: string, handler: (call: YemotCall) => Promise<unknown>) => void;
  }

  export function YemotRouter(options?: {
    printLog?: boolean;
    uncaughtErrorHandler?: (err: Error, call: YemotCall) => Promise<unknown>;
  }): YemotRouterInstance;
}
