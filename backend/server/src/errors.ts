export class HttpError extends Error {
  status: number;

  constructor(status: number, message = "") {
    super(message);
    this.status = status;
  }
}

// 保存したファイルが壊れていて読めない。直すにはどのファイルかが要るので、名前と理由を返す
export class BrokenFileError extends HttpError {
  constructor(file: string, reason: string) {
    super(500, `${file} が壊れています: ${reason}`);
  }
}
