// 保存を 1 本の列で順番に送る。前の保存が終わる前に次を送ると、届く順が入れ替わって古い内容があとに残ることがあるため。
// 1 つが失敗しても、続く保存は送る
export function serial() {
  let last: Promise<unknown> = Promise.resolve();
  return <T>(send: () => Promise<T>): Promise<T> => {
    const result = last.then(send);
    last = result.catch(() => {});
    return result;
  };
}
