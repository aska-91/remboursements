/**
 * The sample files of the demo: one picture and one PDF, both showing only "EXEMPLE / EXAMPLE". Small enough to be part of the
 * app, so the demo needs nothing from outside.
 */
import type { Attachment, Claim } from "../domain/types";
import { fromBase64 } from "../domain/base64";
import type { StoredFile } from "../storage/Storage";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAWgAAAHgAQAAAACgfcrNAAADZklEQVR42u2cTa7TPBSGn+MbpMzIApCaJTBkQglI7INlMLjS9YUOmH3fElgCcySUXoHEkCWkiAWkM19IYwbpXy6N44gf8XM8SWo9cl/bxznnrdSIZ0IzKP1v0vg6Gr3tf6aSBImO2f91L5VWWmmllVZa6b+F9iJmBcuNSLLOQLiUghQ2IsnQ2HL84X1QSWa5AsDhAT4P07d9m5YsmPmm6zjzFwCHjpFZPgkqSSqfAtDslQVoU7cZAAVtPnm90zJEi2u6IduovbSuACCnKcbpBjshTubbYtxH0flqd+fsOL0r3rOosbP+3FwRpNNdbNp1zGlIe5d6eOfXkpIAK9mrfgn9joGdLz/CRp6P7I7beY/jy+nT4HDA7OCX7m1PQz2g5Hx7rd7CmS/DStbzcBz3+6vZlKfP1e6mTiPoZHsSZSByb5yGb85WgPb773dRMZhU3c1FNk63mDpeSZMfDug47QrZCp7nUU/780glazG1pWUlR6F3LXLc0Rt7BduTmBdRSkYCxa99bPvPa+ZWWmmllf6n6GuRdAEJ1xnXKVzapeQsOrMyNHavlPoUVDLHp7guFVtgM0w/8G5Gmx3qB/Gl3ZqVwCwPhczdEXfU5NQHJxD2DWnpCqSBHJ9Frndx5H/C7qi2VLFOwLAC00IW5Y5qMyFOxJVQ5r1VDNWDC0g8EOeO+k5ghL4P2OxEDXfaHWWQYqGMcUfk3VIno35nKXnnoQ6iP+zNyuDOZ5RQrcHLQxvenaoLPzMw1PFpqKiA1UHJnb1ZOTl2VyJXUH8E8VV4Td65rjqWOF98DhdtPdkJJDFOYI5DAFvGOIEZ2CGL8X1OgCKzNVgoXkT4BtJSBge+SdcWqtAPETecwO4JMotwR2BqA/MIJUtJr8D1F3ojYtcDT/vFPkCySHeUBH2JehKllVZaaaWV/vPopYSb+flKkl2BrLujtNJKK625QXOD0korrbTmBs0NSiuttNKaGzQ3KK200kr/NbnB/mIlmhuUVlpppTU3aG5QWmmllVZa6R9Cb8xGPvniWeTYX/Bt61/bONoUQPuojKMFEuEydpZP8M3m2zch/KgVNFN6zdMJdDtNiSTx9Et4NS1Ozrb/+h+lfQEvuCji6NZCZd5EKrmFgDw+VT7qPxaUVlrp4fbbvGVR9L2gSke0r+9XhLOGgtlwAAAAAElFTkSuQmCC";
const PDF = "JVBERi0xLjQKMSAwIG9iajw8L1R5cGUvQ2F0YWxvZy9QYWdlcyAyIDAgUj4+IGVuZG9iagoyIDAgb2JqPDwvVHlwZS9QYWdlcy9LaWRzWzMgMCBSXS9Db3VudCAxPj4gZW5kb2JqCjMgMCBvYmo8PC9UeXBlL1BhZ2UvUGFyZW50IDIgMCBSL01lZGlhQm94WzAgMCAzMDAgMjAwXS9Db250ZW50cyA0IDAgUi9SZXNvdXJjZXM8PC9Gb250PDwvRiA1IDAgUj4+Pj4+PiBlbmRvYmoKNCAwIG9iajw8L0xlbmd0aCA1OT4+c3RyZWFtCkJUIC9GIDI4IFRmIDQwIDEyMCBUZCAoRVhFTVBMRSkgVGogMCAtNDAgVGQgKEVYQU1QTEUpIFRqIEVUCmVuZHN0cmVhbSBlbmRvYmoKNSAwIG9iajw8L1R5cGUvRm9udC9TdWJ0eXBlL1R5cGUxL0Jhc2VGb250L0hlbHZldGljYT4+IGVuZG9iagp4cmVmCjAgNgowMDAwMDAwMDAwIDY1NTM1IGYgCjAwMDAwMDAwMDkgMDAwMDAgbiAKMDAwMDAwMDA1MyAwMDAwMCBuIAowMDAwMDAwMTAzIDAwMDAwIG4gCjAwMDAwMDAyMTMgMDAwMDAgbiAKMDAwMDAwMDMxOCAwMDAwMCBuIAp0cmFpbGVyPDwvU2l6ZSA2L1Jvb3QgMSAwIFI+PgpzdGFydHhyZWYKMzgwCiUlRU9GCg==";

const contentOf = (mime: string) => fromBase64(mime === "application/pdf" ? PDF : PNG);

/** The description of a sample file, for the demo data. */
export function sampleFile(kind: "picture" | "pdf", name: string): Pick<Attachment, "id" | "name" | "mime" | "size"> {
  const mime = kind === "pdf" ? "application/pdf" : "image/png";
  return { id: crypto.randomUUID(), name, mime, size: contentOf(mime).byteLength };
}

/** What to store for the files that the demo expenses have. */
export function demoFiles(claims: Claim[], at: number): StoredFile[] {
  return claims.flatMap((c) => (c.attachments ?? []).map((f) => ({ id: f.id, mime: f.mime, bytes: contentOf(f.mime), at })));
}
