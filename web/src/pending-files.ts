/** Ảnh, tệp dán vào form Tạo issue khi issue chưa có mã: giữ trong form, gửi kèm lúc bấm Tạo */
export const MAX_PENDING_FILES = 10; // bằng giới hạn số tệp một lần tải của máy chủ

export const isInlineImage = (mime: string) => /^image\/(png|jpe?g|gif|webp|bmp)$/.test(mime);

const TOKEN = /\]\(pending:(\d+)\)/g;

/** Đoạn Markdown chèn vào mô tả cho tệp đang chờ; máy chủ thay "pending:<số>" bằng địa chỉ thật */
export const pendingMarkdown = (id: number, file: { name: string; type: string }) =>
  `${isInlineImage(file.type) ? '!' : ''}[${file.name.replace(/[[\]]/g, '')}](pending:${id})`;

/** Tệp còn được nhắc tới trong mô tả (đã xóa dòng của tệp thì không gửi), đánh số lại 0, 1, 2… theo thứ tự gửi */
export function collectPending<F>(description: string, files: Map<number, F>): { description: string; files: F[] } {
  const order: number[] = [];
  const text = description.replace(TOKEN, (all, n) => {
    const id = Number(n);
    if (!files.has(id)) return all;
    if (!order.includes(id)) order.push(id);
    return `](pending:${order.indexOf(id)})`;
  });
  return { description: text, files: order.map((id) => files.get(id)!) };
}
