// Muse Glimmer eşzamanlılık sınırlayıcısı: aynı anda en fazla `max` analiz çalışır, fazlası FIFO sırada bekler.
// Sırada `queueTimeoutMs`'den uzun bekleyen istek 503 ile reddedilir (kota ve sunucu kararlılığı için).
import { HttpError } from "../http";

interface Waiter {
  start: () => void;
  timer: NodeJS.Timeout;
}

export class ConcurrencyLimiter {
  private active = 0;
  private readonly queue: Waiter[] = [];

  constructor(
    readonly max: number,
    readonly queueTimeoutMs: number,
  ) {
    if (!Number.isInteger(max) || max < 1) throw new Error("Eşzamanlılık sınırı en az 1 olmalı.");
  }

  get stats(): { active: number; waiting: number } {
    return { active: this.active, waiting: this.queue.length };
  }

  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.active < this.max) this.active++;
    else await this.waitTurn(); // yer açılınca slot doğrudan bu isteğe devredilir
    try {
      return await task();
    } finally {
      this.release();
    }
  }

  private waitTurn(): Promise<void> {
    return new Promise((resolve, reject) => {
      const waiter: Waiter = {
        start: () => {
          clearTimeout(waiter.timer);
          resolve();
        },
        timer: setTimeout(() => {
          const i = this.queue.indexOf(waiter);
          if (i !== -1) this.queue.splice(i, 1);
          const seconds = Math.round(this.queueTimeoutMs / 1000);
          reject(
            new HttpError(
              503,
              `Şu an çok fazla fiş işleniyor; fişiniz sırada ${seconds} saniyeden uzun bekledi. Lütfen biraz sonra tekrar deneyin.`,
            ),
          );
        }, this.queueTimeoutMs),
      };
      this.queue.push(waiter);
    });
  }

  private release(): void {
    const next = this.queue.shift();
    if (next) next.start();
    else this.active--;
  }
}
