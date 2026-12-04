/** Snapshot undo/redo stack. Holds opaque strings (DrawingManager.exportJSON()). Index points at the current state. */
export class UndoStack {
  private states: string[] = []
  private idx = -1
  constructor(private readonly cap = 100) {}

  /** Reset the history to a single baseline state. */
  reset(initial: string): void { this.states = [initial]; this.idx = 0 }

  get current(): string | null { return this.idx >= 0 ? this.states[this.idx] : null }

  /** Record a new state. No-op when identical to the current one. Drops any redo tail. Returns true if recorded. */
  push(state: string): boolean {
    if (this.idx >= 0 && this.states[this.idx] === state) return false
    this.states = this.states.slice(0, this.idx + 1)
    this.states.push(state)
    if (this.states.length > this.cap) this.states.splice(0, this.states.length - this.cap)
    this.idx = this.states.length - 1
    return true
  }

  get canUndo(): boolean { return this.idx > 0 }
  get canRedo(): boolean { return this.idx >= 0 && this.idx < this.states.length - 1 }
  get size(): number { return this.states.length }

  /** Step back; returns the state to restore, or null. */
  undo(): string | null { if (!this.canUndo) return null; this.idx -= 1; return this.states[this.idx] }
  redo(): string | null { if (!this.canRedo) return null; this.idx += 1; return this.states[this.idx] }
}
