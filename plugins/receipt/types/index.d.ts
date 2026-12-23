/** What stands under an answer: the time and the sum, and in full what the sum went on. */
export type DrawnReceipt = { time: string; sum: string; split?: string }

/** A closing line ("Baked for 5s") a receipt stands in for, by the milliseconds it may tell. */
export type ReplacedLine = { from: number; to: number; isWaiting: boolean }

declare module 'claude-code' {
  interface PluginState {
    receipt: {
      // The chat's size after the last answer; null while it is not known.
      chatTokens: number | null
      // The band stays away until the chat is this large.
      snoozedUntil: number
      // How much of every receipt is drawn.
      mode: 'full' | 'short' | 'off'
      // By the id of the text they stand under.
      receipts: StateFamily<DrawnReceipt>
      replacedLines: ReplacedLine[]
    }
  }
}
