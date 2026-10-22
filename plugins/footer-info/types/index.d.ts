export type Effort = string | number

export type FooterFacts = {
  model: string
  effort?: Effort
  // Input tokens of the last response; absent until the live window's first response.
  tokens?: number
  window?: number
  percent?: number
}

declare module 'claude-code' {
  interface PluginState {
    'footer-info': { facts: FooterFacts | null }
  }
}
