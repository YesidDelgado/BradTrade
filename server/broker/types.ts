/** Contrato de un bróker. El resto de BradTrade solo conoce esto: agregar otro bróker es escribir otro adaptador. */
import type { BrokerStatus, Candle, Direction, Env, Instrument, OptionKind } from "../../shared/types.ts";

export type FeedInstrument = Omit<Instrument, "favorite">;
/** at: momento del último precio según la fuente, en milisegundos. */
export type CandleBatch = { candles: Candle[]; at: number };
export type Quote = { id: string; timeframe: number; candle: Candle; at: number };

export interface MarketFeed {
  ready(): boolean;
  instruments(): Promise<FeedInstrument[]>;
  /** Velas en orden, hasta "to" (segundos UTC, por defecto ahora). La última puede estar en curso. */
  candles(id: string, timeframe: number, count: number, to?: number): Promise<CandleBatch>;
  watch(id: string, timeframe: number): void;
  unwatch(id: string, timeframe: number): void;
  onQuote(fn: (q: Quote) => void): void;
  close(): Promise<void>;
}

export type OrderRequest = {
  env: Env;
  kind: OptionKind;
  instrumentId: string;
  direction: Direction;
  amount: number;
  durationSec: number;
  /** No enviar si el vencimiento real se aparta de la duración pedida. */
  exact?: boolean;
  /** Última comprobación, justo antes de escribir en la conexión. Lanza un error para no enviar. */
  guard(): void;
};
export type OrderAck = { brokerId: string; balanceId: string; expiryAt: number; openPrice: number | null };
export type OrderClosed = { kind: OptionKind; brokerId: string; result: "ganada" | "perdida" | "empate"; pnl: number; openPrice: number | null; closePrice: number | null };
export type Located = { found: "abierta"; brokerId: string } | { found: "cerrada"; closed: OrderClosed } | { found: "ninguna" } | { found: "desconocido" };

/**
 * rechazo: el bróker dijo que no. validacion: BradTrade no la envió. incierto: se envió y no hubo respuesta; nunca se repite.
 */
export type BrokerErrorKind = "rechazo" | "validacion" | "incierto" | "sesion" | "red";
export class BrokerError extends Error {
  kind: BrokerErrorKind;
  constructor(kind: BrokerErrorKind, message: string) {
    super(message);
    this.kind = kind;
  }
}

export interface BrokerConnector extends MarketFeed {
  readonly env: Env;
  status(): BrokerStatus;
  /** Milisegundos del reloj del bróker. */
  serverNow(): number;
  placeOrder(o: OrderRequest): Promise<OrderAck>;
  /** Resultado de una orden conocida; null si sigue abierta o aún no aparece. */
  resolve(kind: OptionKind, brokerId: string): Promise<OrderClosed | null>;
  /** Busca una orden enviada sin respuesta. Solo lee. */
  locate(o: { kind: OptionKind; instrumentId: string; direction: Direction; amount: number; sentAt: number }): Promise<Located>;
  onClosed(fn: (c: OrderClosed) => void): void;
}
