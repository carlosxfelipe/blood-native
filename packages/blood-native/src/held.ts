interface Waiting {
  run: () => void
  slot: number
  type: string
}

const LATEST_WINS = /^top(Scroll|Layout|ContentSizeChange)$/

export class Held {
  private readonly waiting: Waiting[] = []

  get empty(): boolean {
    return this.waiting.length === 0
  }

  add(run: () => void, slot = -1, type = ''): void {
    const last = this.waiting.at(-1)
    if (last?.slot === slot && last.type === type && LATEST_WINS.test(type)) last.run = run
    else this.waiting.push({ run, slot, type })
  }

  runFirst(): void {
    this.waiting.shift()?.run()
  }
}
