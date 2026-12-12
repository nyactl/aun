import type { ClientMessage, ServerMessage } from './protocol';

export interface ConnectionHandlers {
  message(message: ServerMessage): void;
  /** Called when the connection opens or is lost. */
  connectivity(connected: boolean): void;
}

export interface Connection {
  send(message: ClientMessage): void;
}

const firstRetryMilliseconds = 250;
const longestRetryMilliseconds = 4000;

/**
 * Opens the session's WebSocket and reopens it when it drops. Messages sent
 * while it is down are discarded: the welcome message of the next connection
 * tells the page where the shared text stands.
 */
export function connect(handlers: ConnectionHandlers): Connection {
  let socket: WebSocket | null = null;
  let retryMilliseconds = firstRetryMilliseconds;

  const open = (): void => {
    const address = new URL('/api/socket', window.location.href);
    address.protocol = address.protocol === 'https:' ? 'wss:' : 'ws:';
    const current = new WebSocket(address);
    current.addEventListener('open', () => {
      socket = current;
      retryMilliseconds = firstRetryMilliseconds;
      handlers.connectivity(true);
    });
    current.addEventListener('message', (event: MessageEvent<string>) => {
      handlers.message(JSON.parse(event.data) as ServerMessage);
    });
    current.addEventListener('close', () => {
      if (socket === current) {
        socket = null;
        handlers.connectivity(false);
      }
      window.setTimeout(open, retryMilliseconds);
      retryMilliseconds = Math.min(retryMilliseconds * 2, longestRetryMilliseconds);
    });
  };
  open();

  return {
    send(message) {
      socket?.send(JSON.stringify(message));
    },
  };
}
