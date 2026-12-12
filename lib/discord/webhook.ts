// One Discord webhook message, with no pings. With files, sent as multipart: images go as plain attachments,
// one per message, since Discord shows a lone attachment bigger than an embed image or a side-by-side pair.
export type ImageFile = { name: string; data: Buffer };

export async function sendWebhook(url: string, content: string, files: ImageFile[] = [], fetcher: typeof fetch = fetch): Promise<void> {
  const payload = {
    content,
    allowed_mentions: { parse: [] },
    ...(files.length ? { attachments: files.map((f, i) => ({ id: i, filename: f.name })) } : {}),
  };
  let init: RequestInit;
  if (files.length) {
    const form = new FormData();
    form.append("payload_json", JSON.stringify(payload));
    files.forEach((f, i) => form.append(`files[${i}]`, new Blob([new Uint8Array(f.data)], { type: "image/png" }), f.name));
    init = { method: "POST", body: form };
  } else init = { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) };
  const res = await fetcher(url, init);
  if (!res.ok) throw new Error(`Discord answered ${res.status}: ${await res.text().catch(() => "")}`);
}
