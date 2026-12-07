import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("node:dns/promises", () => ({
  lookup: vi.fn(),
}));

import { lookup } from "node:dns/promises";
import { validateDestination } from "../src/workers/webhook.worker";

const mockedLookup = vi.mocked(lookup);

describe("Webhook destination security", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("rejects non-HTTPS destinations", async () => {
    await expect(
      validateDestination("http://example.com/hook"),
    ).rejects.toThrow();
  });

  it("rejects localhost", async () => {
    await expect(
      validateDestination("https://localhost/hook"),
    ).rejects.toThrow();
  });

  it("rejects credentials in destination URL", async () => {
    await expect(
      validateDestination("https://user:pass@example.com/hook"),
    ).rejects.toThrow();
  });

  it("rejects private IPv4 addresses", async () => {
    mockedLookup.mockResolvedValue([
      { address: "127.0.0.1", family: 4 },
    ]);

    await expect(
      validateDestination("https://hooks.example.com"),
    ).rejects.toThrow(/restricted address/i);
  });

  it("rejects private IPv6 addresses", async () => {
    mockedLookup.mockResolvedValue([
      { address: "::1", family: 6 },
    ]);

    await expect(
      validateDestination("https://hooks.example.com"),
    ).rejects.toThrow(/restricted address/i);
  });

  it("rejects mixed public and private DNS results", async () => {
    mockedLookup.mockResolvedValue([
      { address: "8.8.8.8", family: 4 },
      { address: "127.0.0.1", family: 4 },
    ]);

    await expect(
      validateDestination("https://hooks.example.com"),
    ).rejects.toThrow(/restricted address/i);
  });

  it("accepts public DNS and returns a pinned address", async () => {
    mockedLookup.mockResolvedValue([
      { address: "8.8.8.8", family: 4 },
      { address: "1.1.1.1", family: 4 },
    ]);

    const result = await validateDestination(
      "https://hooks.example.com/events",
    );

    expect(result.url.hostname).toBe("hooks.example.com");
    expect(result.address.address).toBe("8.8.8.8");
    expect(result.address.family).toBe(4);

    expect(mockedLookup).toHaveBeenCalledWith(
      "hooks.example.com",
      { all: true, verbatim: true },
    );
  });

  it("rejects non-standard destination ports", async () => {
    await expect(
      validateDestination("https://hooks.example.com:8443"),
    ).rejects.toThrow();
  });

  it("rejects empty DNS results", async () => {
    mockedLookup.mockResolvedValue([]);

    await expect(
      validateDestination("https://hooks.example.com"),
    ).rejects.toThrow(/no DNS addresses/i);
  });
});