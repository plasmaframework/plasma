type Colour = 'black' | 'red' | 'green' | 'yellow' | 'blue' | 'magenta' | 'cyan' | 'white'
export type TerminalModifierName = 'bold' | 'dim' | 'italic' | 'underline' | 'inverse' | 'strikethrough' | 'overline'
export type TerminalForegroundColorName = Colour | `${Colour}Bright` | 'gray' | 'grey'
export type TerminalBackgroundColorName = `bg${Capitalize<TerminalForegroundColorName>}`
export type TerminalStyleName = TerminalModifierName | TerminalForegroundColorName | TerminalBackgroundColorName
export type AnsiStyleCodes = Record<TerminalStyleName, string>

export interface Ansi extends AnsiStyleCodes {
  reset: string
  clearLine: string
  eraseDown: string
  hideCursor: string
  showCursor: string
  /** Absolute, zero-based position. Omitting the row keeps the current line. */
  cursorTo(column: number, row?: number): string
  moveCursor(columns: number, rows: number): string
}
export declare const ansi: Ansi
/** Remove complete CSI and OSC sequences. */
export declare function stripAnsi(value: string): string

export type TerminalEnvironment = Record<string, string | undefined>
export interface ColorSupportOptions {
  stream?: { readonly isTTY?: boolean }
  env?: TerminalEnvironment
}
export declare function shouldUseColors(options?: ColorSupportOptions): boolean

export type TerminalStyle = (value: string) => string
export interface TerminalStyles extends Record<TerminalStyleName, TerminalStyle> {
  readonly enabled: boolean
  readonly reset: string
  /** Apply the outermost style first. */
  format(value: string, ...styles: TerminalStyleName[]): string
}
export interface CreateStylesOptions extends ColorSupportOptions {
  /** Set explicitly to override environment and TTY detection. */
  colors?: boolean
}
export declare function createStyles(options?: CreateStylesOptions): TerminalStyles

export interface TerminalInputStream {
  readonly isTTY?: boolean
}
export interface TerminalOutputStream {
  readonly isTTY?: boolean
  write(chunk: string): unknown
}
export interface TerminalOptions extends CreateStylesOptions {
  stdin?: TerminalInputStream
  stdout?: TerminalOutputStream
  stderr?: TerminalOutputStream
}
export interface Terminal {
  readonly env: TerminalEnvironment
  readonly stderr: TerminalOutputStream
  readonly stdin: TerminalInputStream
  readonly stdout: TerminalOutputStream
  readonly styles: TerminalStyles
  readonly isInteractive: boolean
  readonly isTTY: boolean
  clearLine(): void
  cursorTo(column: number, row?: number): void
  eraseDown(): void
  error(value: string): void
  errorLine(value?: string): void
  hideCursor(): void
  moveCursor(columns: number, rows: number): void
  showCursor(): void
  write(value: string): void
  writeLine(value?: string): void
}
export declare function createTerminal(options?: TerminalOptions): Terminal

export {}
