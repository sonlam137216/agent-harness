export class TodoError extends Error {
  constructor(code, message, exitCode = 1) {
    super(message);
    this.name = 'TodoError';
    this.code = code;
    this.exitCode = exitCode;
  }
}
