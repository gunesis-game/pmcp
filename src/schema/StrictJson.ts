/** Bounded JSON decoding using native JSON.parse with source-aware reviver.
 * Duplicate keys are checked in a lexical preflight because native parsing discards them.
 */
export class StrictJson {
  decode(source: string, maxBytes = 262144): unknown {
    if (typeof source !== "string" || new TextEncoder().encode(source).length > maxBytes) throw new Error("JSON input limit exceeded.");
    // Tokenize only JSON strings and structural tokens; native JSON.parse owns grammar.
    const tokens = /"(?:[^"\\\x00-\x1f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"|[{}\[\]:,]|-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?|true|false|null|[ \t\r\n]+/gy;
    const stack: (Set<string> | null)[] = [];
    let previous: string | undefined;
    let count = 0;
    let offset = 0;
    while (offset < source.length) {
      tokens.lastIndex = offset;
      const match = tokens.exec(source);
      if (!match) throw new Error("Invalid JSON token.");
      offset = tokens.lastIndex;
      const token = match[0];
      if (/^[ \t\r\n]+$/.test(token)) continue;
      if (++count > 32768) throw new Error("JSON token limit exceeded.");
      if (token === "{" || token === "[") {
        stack.push(token === "{" ? new Set() : null);
        if (stack.length > 64) throw new Error("JSON nesting limit exceeded.");
      } else if (token === "}" || token === "]") {
        stack.pop();
      } else if (token === ":" && previous?.startsWith('"')) {
        const keys = stack.at(-1);
        if (keys) {
          const key = JSON.parse(previous) as string;
          if (keys.has(key)) throw new Error("Duplicate JSON object key.");
          keys.add(key);
        }
      }
      previous = token;
    }
    const value = JSON.parse(source, (_key, value, context) => {
      if (typeof value === "number") {
        this.#number(value);
        if (this.#decimal(context.source) !== this.#decimal(JSON.stringify(value))) throw new Error("JSON number loses precision.");
      }
      if (typeof value === "string" && !value.isWellFormed()) throw new Error("Invalid Unicode string.");
      return value;
    });
    this.encode(value, maxBytes);
    return value;
  }

  encode(value: unknown, maxBytes = 262144): string {
    const seen = new Set<object>();
    let count = 0;
    const visit = (item: unknown, depth: number): string => {
      if (++count > 32768 || depth > 64) throw new Error("JSON complexity limit exceeded.");
      if (item === null || typeof item === "boolean") return JSON.stringify(item);
      if (typeof item === "string") {
        if (!item.isWellFormed()) throw new Error("Invalid Unicode string.");
        return JSON.stringify(item);
      }
      if (typeof item === "number") {
        this.#number(item);
        return JSON.stringify(item);
      }
      if (typeof item !== "object" || seen.has(item)) throw new Error("Expected a plain JSON tree.");
      seen.add(item);
      if (Array.isArray(item)) {
        if (Object.keys(item).length !== item.length) throw new Error("Expected a dense JSON array.");
        return "[" + Array.from({length:item.length}, (_,i) => {
          const descriptor = Object.getOwnPropertyDescriptor(item,String(i));
          if (!descriptor || !("value" in descriptor)) throw new Error("Expected a JSON array value.");
          return visit(descriptor.value,depth+1);
        }).join(",") + "]";
      }
      if (Object.getPrototypeOf(item) !== Object.prototype && Object.getPrototypeOf(item) !== null) throw new Error("Expected a plain JSON object.");
      const keys = Reflect.ownKeys(item);
      if (keys.some(key => typeof key !== "string")) throw new Error("Invalid JSON key.");
      return "{" + (keys as string[]).sort().map(key => {
        if (!key.isWellFormed()) throw new Error("Invalid Unicode key.");
        const descriptor = Object.getOwnPropertyDescriptor(item,key)!;
        if (!descriptor.enumerable || !("value" in descriptor)) throw new Error("Expected a JSON object value.");
        return JSON.stringify(key) + ":" + visit(descriptor.value,depth+1);
      }).join(",") + "}";
    };
    const json = visit(value,0);
    if (new TextEncoder().encode(json).length > maxBytes) throw new Error("JSON exceeds " + maxBytes + " UTF-8 bytes.");
    return json;
  }

  #number(value: number) {
    if (!Number.isFinite(value) || Object.is(value,-0) || (Number.isInteger(value) && !Number.isSafeInteger(value))) throw new Error("JSON number cannot be represented losslessly.");
  }

  // Normalize decimal spelling without converting the input through floating point.
  #decimal(source: string): string {
    const match = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(source);
    if (!match) throw new Error("Invalid JSON number.");
    const fraction = match[3] ?? "";
    let digits = (match[2] + fraction).replace(/^0+/,"");
    if (!digits) return "0";
    let exponent = Number(match[4] ?? "0") - fraction.length;
    if (!Number.isSafeInteger(exponent)) throw new Error("JSON exponent limit exceeded.");
    const trailing = /0+$/.exec(digits)?.[0].length ?? 0;
    if (trailing) { digits = digits.slice(0,-trailing); exponent += trailing; }
    return match[1] + digits + "e" + exponent;
  }
}
