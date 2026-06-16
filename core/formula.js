const FUNCTIONS = {
  IF: (condition, yes, no) => (condition ? yes : no),
  AND: (...values) => values.every(Boolean),
  OR: (...values) => values.some(Boolean),
  NOT: (value) => !value,
  MIN: (...values) => Math.min(...values),
  MAX: (...values) => Math.max(...values),
  ROUND: (value, digits = 0) => {
    const factor = 10 ** digits;
    return Math.round(value * factor) / factor;
  },
  ISEMPTY: (value) => value === null || value === undefined || value === ""
};

export function evaluateFormula(formula, fields = {}, parameters = {}) {
  if (!String(formula || "").trim()) return null;
  const parser = new Parser(tokenize(formula), fields, parameters);
  const value = parser.parseExpression();
  parser.expect("eof");
  if (typeof value === "number" && !Number.isFinite(value)) throw new Error("公式結果不是有效數字");
  return value;
}

export function evaluateFields(baseFields, definitions, parameters) {
  const values = { ...baseFields };
  const errors = {};
  const formulaDefinitions = new Map(
    definitions.filter((item) => item.type === "formula").map((item) => [item.key, item])
  );
  const visiting = new Set();
  const visited = new Set();

  const resolve = (key) => {
    if (visited.has(key)) return values[key];
    if (visiting.has(key)) throw new Error(`循環引用：${[...visiting, key].join(" → ")}`);
    const definition = formulaDefinitions.get(key);
    if (!definition) return values[key];
    visiting.add(key);
    try {
      const references = extractReferences(definition.formula);
      for (const reference of references) {
        if (formulaDefinitions.has(reference)) values[reference] = resolve(reference);
      }
      values[key] = evaluateFormula(definition.formula, values, parameters);
      visited.add(key);
      return values[key];
    } finally {
      visiting.delete(key);
    }
  };

  for (const key of formulaDefinitions.keys()) {
    try {
      resolve(key);
    } catch (error) {
      errors[key] = error.message;
    }
  }
  if (Object.values(errors).some((message) => message.includes("循環引用"))) {
    for (const key of formulaDefinitions.keys()) {
      if (!visited.has(key)) errors[key] ||= "偵測到公式循環引用";
    }
  }
  return { values, errors };
}

export function isFieldVisible(definition, fields, parameters) {
  if (!definition.visibleWhen) return true;
  try {
    return Boolean(evaluateFormula(definition.visibleWhen, fields, parameters));
  } catch {
    return false;
  }
}

function extractReferences(formula) {
  return tokenize(formula)
    .filter((token) => token.type === "identifier" && !FUNCTIONS[token.value.toUpperCase()])
    .map((token) => token.value);
}

function tokenize(input) {
  const tokens = [];
  const source = String(input);
  let index = 0;
  while (index < source.length) {
    const rest = source.slice(index);
    const whitespace = rest.match(/^\s+/);
    if (whitespace) {
      index += whitespace[0].length;
      continue;
    }
    const number = rest.match(/^(?:\d+\.?\d*|\.\d+)/);
    if (number) {
      tokens.push({ type: "number", value: Number(number[0]) });
      index += number[0].length;
      continue;
    }
    const string = rest.match(/^"([^"\\]|\\.)*"|^'([^'\\]|\\.)*'/);
    if (string) {
      tokens.push({ type: "string", value: JSON.parse(`"${string[0].slice(1, -1).replace(/"/g, '\\"')}"`) });
      index += string[0].length;
      continue;
    }
    const parameter = rest.match(/^@[A-Za-z_][A-Za-z0-9_]*/);
    if (parameter) {
      tokens.push({ type: "parameter", value: parameter[0].slice(1) });
      index += parameter[0].length;
      continue;
    }
    const identifier = rest.match(/^[A-Za-z_][A-Za-z0-9_]*/);
    if (identifier) {
      tokens.push({ type: "identifier", value: identifier[0] });
      index += identifier[0].length;
      continue;
    }
    const operator = rest.match(/^(>=|<=|==|!=|&&|\|\||[+\-*/%><!,()])/);
    if (operator) {
      const value = operator[0];
      tokens.push({ type: ["(", ")", ","].includes(value) ? value : "operator", value });
      index += value.length;
      continue;
    }
    throw new Error(`無效語法：${source[index]}`);
  }
  tokens.push({ type: "eof", value: null });
  return tokens;
}

class Parser {
  constructor(tokens, fields, parameters) {
    this.tokens = tokens;
    this.fields = fields;
    this.parameters = parameters;
    this.index = 0;
  }

  parseExpression() {
    return this.parseOr();
  }

  parseOr() {
    let left = this.parseAnd();
    while (this.matchOperator("||") || this.matchWord("OR")) left = Boolean(left) || Boolean(this.parseAnd());
    return left;
  }

  parseAnd() {
    let left = this.parseEquality();
    while (this.matchOperator("&&") || this.matchWord("AND")) left = Boolean(left) && Boolean(this.parseEquality());
    return left;
  }

  parseEquality() {
    let left = this.parseComparison();
    while (this.peek().type === "operator" && ["==", "!="].includes(this.peek().value)) {
      const operator = this.advance().value;
      const right = this.parseComparison();
      left = operator === "==" ? left === right : left !== right;
    }
    return left;
  }

  parseComparison() {
    let left = this.parseTerm();
    while (this.peek().type === "operator" && [">", ">=", "<", "<="].includes(this.peek().value)) {
      const operator = this.advance().value;
      const right = this.parseTerm();
      if (operator === ">") left = left > right;
      if (operator === ">=") left = left >= right;
      if (operator === "<") left = left < right;
      if (operator === "<=") left = left <= right;
    }
    return left;
  }

  parseTerm() {
    let left = this.parseFactor();
    while (this.peek().type === "operator" && ["+", "-"].includes(this.peek().value)) {
      const operator = this.advance().value;
      const right = this.parseFactor();
      left = operator === "+" ? left + right : left - right;
    }
    return left;
  }

  parseFactor() {
    let left = this.parseUnary();
    while (this.peek().type === "operator" && ["*", "/", "%"].includes(this.peek().value)) {
      const operator = this.advance().value;
      const right = this.parseUnary();
      if ((operator === "/" || operator === "%") && right === 0) throw new Error("公式不可除以零");
      if (operator === "*") left *= right;
      if (operator === "/") left /= right;
      if (operator === "%") left %= right;
    }
    return left;
  }

  parseUnary() {
    if (this.matchOperator("-")) return -Number(this.parseUnary());
    if (this.matchOperator("!")) return !this.parseUnary();
    if (this.matchWord("NOT")) return !this.parseUnary();
    return this.parsePrimary();
  }

  parsePrimary() {
    const token = this.advance();
    if (token.type === "number" || token.type === "string") return token.value;
    if (token.type === "parameter") {
      if (!(token.value in this.parameters)) throw new Error(`專案參數 @${token.value} 不存在`);
      return this.parameters[token.value];
    }
    if (token.type === "identifier") {
      const upper = token.value.toUpperCase();
      if (upper === "TRUE") return true;
      if (upper === "FALSE") return false;
      if (upper === "NULL") return null;
      if (this.match("(")) {
        const fn = FUNCTIONS[upper];
        if (!fn) throw new Error(`函數 ${token.value} 不存在`);
        const args = [];
        if (!this.match(")")) {
          do args.push(this.parseExpression());
          while (this.match(","));
          this.expect(")");
        }
        return fn(...args);
      }
      if (!(token.value in this.fields)) throw new Error(`欄位 ${token.value} 不存在`);
      return this.fields[token.value];
    }
    if (token.type === "(") {
      const value = this.parseExpression();
      this.expect(")");
      return value;
    }
    throw new Error("公式語法無效");
  }

  match(type) {
    if (this.peek().type !== type) return false;
    this.advance();
    return true;
  }

  matchOperator(operator) {
    if (this.peek().type !== "operator" || this.peek().value !== operator) return false;
    this.advance();
    return true;
  }

  matchWord(word) {
    if (this.peek().type !== "identifier" || this.peek().value.toUpperCase() !== word) return false;
    this.advance();
    return true;
  }

  expect(type) {
    const token = this.advance();
    if (token.type !== type) throw new Error("公式語法無效");
    return token;
  }

  peek() {
    return this.tokens[this.index];
  }

  advance() {
    return this.tokens[this.index++];
  }
}
