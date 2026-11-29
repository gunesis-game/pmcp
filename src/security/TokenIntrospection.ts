import { ProviderBackoff } from "./ProviderBackoff.ts";
import { StrictJson } from "../schema/StrictJson.ts";
import { OAuthError, OAuthErrorCode } from "@modelcontextprotocol/server";

/** RFC 7662 online check against a configured authorization server. Never cache active decisions. */
export class TokenIntrospection {
  readonly #endpoint: URL;
  readonly #authorization: string;
  readonly #json = new StrictJson();
  readonly #backoff:ProviderBackoff;

  constructor(config: { endpoint: string; clientId: string; clientSecret: string }, clock?:()=>number) {
    this.#backoff=new ProviderBackoff(clock);
    const endpoint = new URL(config.endpoint);
    if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password || endpoint.hash || endpoint.search ||
        !config.clientId || !config.clientSecret || config.clientId.length > 1024 || config.clientSecret.length > 4096) {
      throw new Error("Invalid introspection configuration.");
    }
    this.#endpoint = endpoint;
    const encode = (value: string) => new URLSearchParams({ x: value }).toString().slice(2);
    this.#authorization = "Basic " + btoa(encode(config.clientId) + ":" + encode(config.clientSecret));
  }

  async active(token: string): Promise<boolean> {
    try {
      return await this.#backoff.run(async()=>{
      const signal=AbortSignal.timeout(3000);
      const response = await fetch(this.#endpoint, {
        method: "POST", redirect: "error", cache: "no-store",
        signal,
        headers: { Authorization: this.#authorization, "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
        body: new URLSearchParams({ token, token_type_hint: "access_token" })
      });
      signal.throwIfAborted();
      if (!response.ok || !response.body || !/^application\/json(?:\s*;|$)/i.test(response.headers.get("Content-Type") ?? "")) {
        await response.body?.cancel();
        throw new Error("Invalid introspection response.");
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder("utf-8", { fatal: true });
      let size = 0;
      let text = "";
      try {
        while (true) {
          signal.throwIfAborted();
          const { done, value } = await reader.read();
          signal.throwIfAborted();
          if (done) break;
          size += value.byteLength;
          if (size > 16384) throw new Error("Introspection response too large.");
          text += decoder.decode(value, { stream: true });
        }
        text += decoder.decode();
      } finally {
        await reader.cancel();
        reader.releaseLock();
      }
      const result = this.#json.decode(text, 16384) as {active?:unknown};
      if (!result || typeof result !== "object" || Array.isArray(result) || typeof result.active !== "boolean") {
        throw new Error("Invalid introspection response.");
      }
      signal.throwIfAborted();
      return result.active;
      });
    } catch {
      throw new OAuthError(OAuthErrorCode.ServerError, "Token status unavailable");
    }
  }
}
