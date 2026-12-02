/** Swappable media. Memory for tests. Disk buckets for the preview server. */

export function createMemoryMedia() {
  const objects = new Map();
  return {
    id: "memory",
    async put({ bucket, bytes, mime, filename }) {
      if (bucket !== "durable" && bucket !== "preview") {
        throw new Error("bucket must be durable or preview");
      }
      const id = `${bucket}-${objects.size + 1}`;
      const body = Buffer.from(bytes);
      objects.set(id, { bucket, mime, filename: filename || "file", body });
      return { id, bucket, mime, filename: filename || "file", size: body.length };
    },
    async get(id) {
      const row = objects.get(id);
      if (!row) return null;
      return row;
    },
  };
}
