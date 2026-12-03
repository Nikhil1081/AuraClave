import { describe, expect, it } from "vitest";
import { assertUploadAllowed, classifyKind, safeFileName } from "../../services/cloudinary.service.js";

describe("upload validation", () => {
  it("accepts an allowed type within the size limit", () => {
    expect(() => assertUploadAllowed("image/png", 1024)).not.toThrow();
    expect(() => assertUploadAllowed("application/pdf", 2 * 1024 * 1024)).not.toThrow();
  });

  it("rejects an executable disguised as an upload", () => {
    expect(() => assertUploadAllowed("application/x-msdownload", 1024)).toThrow(/not allowed/i);
    expect(() => assertUploadAllowed("application/x-sh", 512)).toThrow(/not allowed/i);
  });

  it("rejects an empty file", () => {
    expect(() => assertUploadAllowed("image/png", 0)).toThrow(/empty/i);
  });

  it("rejects a file past the configured limit", () => {
    expect(() => assertUploadAllowed("image/png", 500 * 1024 * 1024)).toThrow(/smaller/i);
  });

  it("classifies types into the kinds the UI switches on", () => {
    expect(classifyKind("image/webp")).toBe("image");
    expect(classifyKind("video/mp4")).toBe("video");
    expect(classifyKind("audio/mpeg")).toBe("audio");
    expect(classifyKind("application/pdf")).toBe("document");
    expect(classifyKind("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")).toBe("document");
    expect(classifyKind("application/zip")).toBe("other");
  });
});

describe("file name sanitising", () => {
  it("strips directory traversal", () => {
    expect(safeFileName("../../../etc/passwd")).toBe("passwd");
    expect(safeFileName("..\\..\\windows\\system32\\cmd.exe")).toBe("cmd.exe");
  });

  it("removes characters that break storage paths", () => {
    expect(safeFileName('re:port<1>|draft?.pdf')).toBe("re_port_1__draft_.pdf");
  });

  it("always returns something usable", () => {
    expect(safeFileName("")).toBe("file");
    expect(safeFileName("/")).toBe("file");
  });

  it("keeps an ordinary name intact", () => {
    expect(safeFileName("Q4 Report (final).pdf")).toBe("Q4 Report (final).pdf");
  });
});
