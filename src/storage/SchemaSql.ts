/** Strict token comparison for the bundled version-1 DDL grammar, not a general SQL parser. */
export class SchemaSql {
  static tokens(sql:unknown):string[]|null{
    if(typeof sql!=="string")return null;
    const tokens:string[]=[];
    // Only ASCII SQL whitespace is ignored. Quoted strings are indivisible.
    // Unsupported syntax (including comments) fails closed.
    const token=/[ \t\r\n\f]+|'(?:''|[^'])*'|[A-Za-z_][A-Za-z_0-9]*|[0-9]+|>=|<=|<>|!=|==|[(),=<>]/y;
    let offset=0;
    while(offset<sql.length){
      token.lastIndex=offset;
      const match=token.exec(sql);
      if(!match)return null;
      const value=match[0];
      if(!/^[ \t\r\n\f]/.test(value))tokens.push(value);
      offset=token.lastIndex;
    }
    return tokens;
  }
}
