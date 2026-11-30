import fs from "fs";
import PDFDocument from "pdfkit";

export interface ArithmeticType {
  id: string;
  name: string;
  grade: number;
  example: string;
}

export interface ArithmeticOptions {
  grade?: number;
  count?: number;
  types?: string[];
  seed?: number;
  answers?: boolean;
  allowRepeats?: boolean;
}

export interface ArithmeticQuestion {
  type: string;
  text: string;
  answer?: string;
}

export interface ArithmeticExercise {
  grade: number;
  seed: number;
  questions: ArithmeticQuestion[];
}

export type ArithmeticLayout =
  | "3"
  | "4"
  | "5"
  | "3-work"
  | "4-work"
  | "5-work";

export interface ParsedLayout {
  layout: ArithmeticLayout;
  columns: number;
  workspace: boolean;
  rowsPerPage: number;
  questionsPerPage: number;
}

export interface RenderPdfOptions {
  layout?: ArithmeticLayout;
  title?: string;
  includeAnswerSheet?: boolean;
  fontPath?: string;
  catalog?: ArithmeticType[];
}

export interface RemoteApiOptions {
  apiBase?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export interface ArithmeticFetchResult<T> {
  data: T;
  source: "remote" | "local";
}

export const DEFAULT_CYEAM_API_BASE =
  process.env.CYEAM_API_BASE || "https://www.cyeam.com";

export const ARITHMETIC_CATALOG: ArithmeticType[] = [
  { id: "add", name: "100以内加法", grade: 1, example: "12＋23" },
  { id: "subtract", name: "100以内减法", grade: 1, example: "23－12" },
  { id: "chain-add", name: "连加", grade: 1, example: "12＋23＋34" },
  { id: "chain-subtract", name: "连减", grade: 1, example: "33－12－11" },
  { id: "mixed-add-subtract", name: "加减混合", grade: 1, example: "33＋12－11" },
  { id: "money", name: "人民币计算", grade: 1, example: "3元5角＝（ ）角" },
  { id: "column-add", name: "100以内竖式加法", grade: 2, example: "36＋28" },
  { id: "column-subtract", name: "100以内竖式减法", grade: 2, example: "74－28" },
  { id: "column-mixed", name: "100以内竖式连加减", grade: 2, example: "33＋12－11" },
  { id: "multiply", name: "表内乘法", grade: 2, example: "3×5" },
  { id: "multiply-add", name: "乘加", grade: 2, example: "3×8＋5" },
  { id: "multiply-subtract", name: "乘减", grade: 2, example: "3×8－5" },
  { id: "divide", name: "表内除法", grade: 2, example: "24÷8" },
  { id: "mixed-multiply-divide", name: "乘除混合", grade: 2, example: "3×8÷4" },
  { id: "remainder", name: "有余数除法", grade: 2, example: "25÷8＝（ ）……（ ）" },
  { id: "three-digit-add", name: "三位数加法", grade: 2, example: "223＋214" },
  { id: "three-digit-subtract", name: "三位数减法", grade: 2, example: "223－214" },
  { id: "three-digit-chain", name: "三位数连加减", grade: 2, example: "555＋214－214" },
  { id: "length", name: "长度单位换算", grade: 2, example: "2米35厘米＝（ ）厘米" },
  { id: "three-digit-divide", name: "三位数除以一位数", grade: 3, example: "804÷2" },
  { id: "round-multiply", name: "整十整百整千乘法", grade: 4, example: "200×400" },
  { id: "product-change", name: "积的变化规律", grade: 4, example: "已知12×3＝36，120×30＝（ ）" },
  { id: "split-multiply", name: "两位数乘两位数拆分", grade: 4, example: "23×12" },
  { id: "mult-3x2", name: "三位数乘两位数", grade: 4, example: "304×12" },
  { id: "round-3x2", name: "三位数乘两位数整十整百", grade: 4, example: "320×40" },
  { id: "add-laws", name: "加法交换律结合律", grade: 4, example: "48＋75＋52" },
  { id: "multiply-laws", name: "乘法交换律结合律", grade: 4, example: "25×13×4" },
  { id: "distribute", name: "乘法分配律", grade: 4, example: "（20＋4）×25" },
  { id: "large-number", name: "大数读写与填空", grade: 4, example: "50个万写作（ ）" },
  { id: "round-division", name: "整十整百除法", grade: 4, example: "800÷20" },
  { id: "negative", name: "正负数", grade: 4, example: "－5℃比－8℃高（ ）℃" },
  { id: "quantity", name: "数量关系", grade: 4, example: "80千米/时×4时" },
  { id: "estimate", name: "乘法估算", grade: 4, example: "21×26≈（ ）" },
  { id: "mixed-operations", name: "混合运算", grade: 4, example: "61×8＋106" },
];

export function getArithmeticTypes(grade = 0): ArithmeticType[] {
  if (!grade) return [...ARITHMETIC_CATALOG];
  return ARITHMETIC_CATALOG.filter((item) => item.grade === grade);
}

export function parseLayout(layout: string = "4"): ParsedLayout {
  const valid: ArithmeticLayout[] = ["3", "4", "5", "3-work", "4-work", "5-work"];
  const normalized = (valid.includes(layout as ArithmeticLayout) ? layout : "4") as ArithmeticLayout;
  const workspace = normalized.endsWith("-work");
  const columns = parseInt(normalized, 10);
  const rowsPerPage = workspace ? 10 : 20;
  return {
    layout: normalized,
    columns,
    workspace,
    rowsPerPage,
    questionsPerPage: columns * rowsPerPage,
  };
}

// Deterministic seeded PRNG (Mulberry32)
class SeededRandom {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0;
  }

  next(): number {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  intn(max: number): number {
    if (max <= 0) return 0;
    return Math.floor(this.next() * max);
  }

  range(lo: number, hi: number): number {
    if (hi <= lo) return lo;
    return lo + this.intn(hi - lo + 1);
  }

  shuffle<T>(arr: T[]): void {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = this.intn(i + 1);
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
  }
}

function grade4DivisionQuestions(): string[] {
  const questions: string[] = [];
  for (const scale of [1, 10, 100]) {
    for (let digit = 1; digit <= 9; digit++) {
      const divisor = digit * scale;
      for (const quotientScale of [1, 10, 100]) {
        for (let quotientDigit = 2; quotientDigit <= 9; quotientDigit++) {
          const dividend = divisor * quotientDigit * quotientScale;
          if (dividend <= 1000 && dividend % 10 === 0) {
            questions.push(`${dividend}÷${divisor}＝`);
          }
        }
      }
    }
  }
  return questions;
}

const GRADE4_DIVISIONS = grade4DivisionQuestions();

function arithmeticCandidate(r: SeededRandom, kind: string): ArithmeticQuestion {
  const n = (lo: number, hi: number) => r.range(lo, hi);
  const q = (text: string, answer: number | string): ArithmeticQuestion => ({
    type: kind,
    text,
    answer: String(answer),
  });
  const expr = (a: number, op: string, b: number, answer: number) =>
    q(`${a}${op}${b}＝（ ）`, answer);

  let a = n(1, 9);
  let b = n(1, 9);
  let c = n(1, 9);

  switch (kind) {
    case "add":
    case "column-add": {
      a = n(10, 90);
      b = n(10, 100 - a);
      const v = expr(a, "＋", b, a + b);
      if (kind === "column-add") v.text = "列竖式计算：" + v.text;
      return v;
    }
    case "subtract":
    case "column-subtract": {
      a = n(10, 99);
      b = n(10, a);
      const v = expr(a, "－", b, a - b);
      if (kind === "column-subtract") v.text = "列竖式计算：" + v.text;
      return v;
    }
    case "chain-add": {
      a = n(10, 70);
      b = n(10, 90 - a);
      c = n(1, 100 - a - b);
      return q(`${a}＋${b}＋${c}＝（ ）`, a + b + c);
    }
    case "chain-subtract": {
      a = n(30, 100);
      b = n(10, a - 10);
      c = n(1, a - b);
      return q(`${a}－${b}－${c}＝（ ）`, a - b - c);
    }
    case "mixed-add-subtract":
    case "column-mixed": {
      a = n(10, 70);
      b = n(10, 100 - a);
      c = n(1, a + b);
      const v = q(`${a}＋${b}－${c}＝（ ）`, a + b - c);
      if (kind === "column-mixed") v.text = "列竖式计算：" + v.text;
      return v;
    }
    case "money": {
      switch (n(0, 3)) {
        case 0:
          return q(`${a}元${b}角＝（ ）角`, `${a * 10 + b}角`);
        case 1:
          return q(`${a}角${b}分＝（ ）分`, `${a * 10 + b}分`);
        case 2:
          return q(`${a}元＋${b}角＝（ ）元（ ）角`, `${a}元${b}角`);
        default:
          return q(`${a}元－${b}角＝（ ）元（ ）角`, `${a - 1}元${10 - b}角`);
      }
    }
    case "multiply":
      return expr(a, "×", b, a * b);
    case "multiply-add":
      return q(`${a}×${b}＋${c}＝（ ）`, a * b + c);
    case "multiply-subtract": {
      c = n(1, Math.min(9, a * b));
      return q(`${a}×${b}－${c}＝（ ）`, a * b - c);
    }
    case "divide":
      return expr(a * b, "÷", b, a);
    case "mixed-multiply-divide": {
      const divisors: number[] = [];
      for (let d = 1; d <= 9; d++) {
        if ((a * b) % d === 0 && (a * b) / d <= 9) {
          divisors.push(d);
        }
      }
      c = divisors[r.intn(divisors.length)];
      if (n(0, 1) === 0) {
        return q(`${a}×${b}÷${c}＝（ ）`, (a * b) / c);
      }
      return q(`${a * b}÷${b}×${c}＝（ ）`, a * c);
    }
    case "remainder": {
      b = n(2, 9);
      c = n(1, b - 1);
      return q(`${a * b + c}÷${b}＝（ ）……（ ）`, `${a}……${c}`);
    }
    case "three-digit-add": {
      a = n(100, 899);
      b = n(100, 999 - a);
      return expr(a, "＋", b, a + b);
    }
    case "three-digit-subtract": {
      a = n(100, 999);
      b = n(100, a);
      return expr(a, "－", b, a - b);
    }
    case "three-digit-chain": {
      a = n(100, 699);
      b = n(100, 899 - a);
      c = n(100, a + b);
      if (n(0, 1) === 0) {
        c = n(100, 999 - a - b);
        return q(`${a}＋${b}＋${c}＝（ ）`, a + b + c);
      }
      return q(`${a}＋${b}－${c}＝（ ）`, a + b - c);
    }
    case "length": {
      b = n(1, 99);
      switch (n(0, 2)) {
        case 0:
          return q(`${a}米${b}厘米＝（ ）厘米`, `${a * 100 + b}厘米`);
        case 1:
          return q(`${a * 100 + b}厘米＝（ ）米（ ）厘米`, `${a}米${b}厘米`);
        default:
          return q(`${a}米－${b}厘米＝（ ）厘米`, `${a * 100 - b}厘米`);
      }
    }
    case "three-digit-divide": {
      b = n(2, 9);
      const maxQ = Math.floor(999 / b);
      let quotient: number;
      const x = n(0, 19);
      if (x < 7) {
        const h = n(1, Math.floor(maxQ / 100));
        const maxLow = maxQ - h * 100;
        if (n(0, 1) === 0 && maxLow >= 10) {
          quotient = h * 100 + n(1, Math.min(9, Math.floor(maxLow / 10))) * 10;
        } else {
          quotient = h * 100 + n(1, Math.min(9, maxLow));
        }
      } else if (x < 16) {
        quotient = n(100, maxQ);
      } else {
        const lo = Math.max(10, Math.floor((100 + b - 1) / b));
        quotient = n(lo, Math.min(99, maxQ));
      }
      return q(`${b * quotient}÷${b}＝（ ）`, quotient);
    }
    case "round-multiply": {
      a = n(2, 30);
      b = n(1, 9) * [10, 100, 1000][n(0, 2)];
      if (n(0, 1) === 0) a *= 10;
      return expr(a, "×", b, a * b);
    }
    case "product-change": {
      a = n(11, 19);
      b = n(2, 5);
      const x = [1, 10, 100][n(0, 2)];
      const y = [10, 100][n(0, 1)];
      return q(`已知${a}×${b}＝${a * b}，${a * x}×${b * y}＝（ ）`, a * b * x * y);
    }
    case "split-multiply": {
      a = n(11, 25);
      b = n(11, 15);
      return expr(a, "×", b, a * b);
    }
    case "mult-3x2": {
      switch (n(0, 2)) {
        case 0:
          a = n(0, 2) === 0 ? n(2, 9) * 100 + n(1, 9) : n(101, 999);
          b = n(11, 99);
          return expr(a, "×", b, a * b);
        case 1:
          a = n(10, 99) * 10;
          b = n(11, 99);
          return expr(a, "×", b, a * b);
        default:
          a = n(11, 99);
          b = n(10, 99) * 10;
          return expr(a, "×", b, a * b);
      }
    }
    case "round-3x2": {
      a = n(10, 99) * 10;
      b = n(1, 9) * 10;
      return expr(a, "×", b, a * b);
    }
    case "add-laws": {
      a = n(11, 89);
      b = n(11, 199);
      c = 100 - a;
      return q(`${a}＋${b}＋${c}＝（ ）`, a + b + c);
    }
    case "multiply-laws": {
      const pairs: [number, number][] = [
        [25, 4],
        [125, 8],
        [50, 2],
      ];
      const pair = pairs[n(0, 2)];
      b = n(3, 29);
      return q(`${pair[0]}×${b}×${pair[1]}＝（ ）`, pair[0] * b * pair[1]);
    }
    case "distribute": {
      a = n(11, 89);
      b = [5, 25, 50, 125][n(0, 3)];
      switch (n(0, 3)) {
        case 0:
          c = n(1, 9);
          a = n(2, 8) * 10;
          return q(`（${a}＋${c}）×${b}＝（ ）`, (a + c) * b);
        case 1:
          return q(`${a}×${b}＋${100 - a}×${b}＝（ ）`, 100 * b);
        case 2:
          return q(`99×${a}＝（ ）`, 99 * a);
        default:
          a = n(2, 9) * 10;
          c = n(1, 9);
          return q(`${b}×（${a}－${c}）＝（ ）`, b * (a - c));
      }
    }
    case "large-number": {
      const isYi = n(0, 1) === 0;
      const unit = isYi ? "亿" : "万";
      const scale = isYi ? 100000000 : 10000;
      a = n(10, 999);
      switch (n(0, 3)) {
        case 0:
          return q(`${a * scale}里面有（ ）个${unit}`, a);
        case 1:
          return q(`${a}个${unit}写作（ ）`, a * scale);
        case 2: {
          b = n(1, 9);
          const rounded = a + (b >= 5 ? 1 : 0);
          return q(
            `${a * scale + b * (scale / 10)}≈（ ）${unit}（四舍五入到${unit}位）`,
            `${rounded}${unit}`
          );
        }
        default:
          b = n(1, 9);
          return q(`${a * scale + b * 1000}由${a}个${unit}和（ ）个千组成`, b);
      }
    }
    case "round-division": {
      const text = GRADE4_DIVISIONS[r.intn(GRADE4_DIVISIONS.length)];
      const match = text.match(/^(\d+)÷(\d+)＝$/);
      const dividend = match ? parseInt(match[1], 10) : 0;
      const divisor = match ? parseInt(match[2], 10) : 1;
      return q(text, Math.floor(dividend / divisor));
    }
    case "negative": {
      a = n(1, 30);
      b = n(1, 30);
      switch (n(0, 5)) {
        case 0: {
          const answer = -a < -b ? "＜" : -a > -b ? "＞" : "＝";
          return q(`－${a}℃○－${b}℃`, answer);
        }
        case 1:
          return q(`－${a}℃比－${a + b}℃高（ ）℃`, `${b}℃`);
        case 2:
          return q(`＋${a}和－${b}相差（ ）`, a + b);
        case 3: {
          const direction = ["东", "西"][n(0, 1)];
          const meters = n(1, 99);
          const answer = direction === "西" ? `－${meters}米` : `＋${meters}米`;
          return q(`规定向东为正，向${direction}${meters}米记作（ ）米`, answer);
        }
        case 4: {
          const action = ["答对加", "答错扣"][n(0, 1)];
          const points = n(1, 99);
          const answer = action === "答错扣" ? `－${points}分` : `＋${points}分`;
          return q(`${action}${points}分记作（ ）分`, answer);
        }
        default: {
          const meters = n(1, 99) * 10;
          return q(`－${meters}米表示低于海平面（ ）米`, `${meters}米`);
        }
      }
    }
    case "quantity": {
      a = n(2, 9);
      b = n(2, 9);
      switch (n(0, 3)) {
        case 0:
          return q(`每本书${a}元，买${b}本，一共（ ）元。`, `${a * b}元`);
        case 1:
          return q(`每小时行${a * 10}千米，行驶${b}小时，共行（ ）千米。`, `${a * 10 * b}千米`);
        case 2:
          return q(
            `两人同时从两地相向而行，速度分别为每分钟${a * 10}米和${b * 10}米，${c}分钟相遇，两地相距（ ）米。`,
            `${(a + b) * 10 * c}米`
          );
        default:
          return q(`${a}本书共${a * b}元，每本（ ）元。`, `${b}元`);
      }
    }
    case "estimate": {
      a = n(11, 39);
      b = n(11, 39);
      if (n(0, 1) === 0) {
        a = n(101, 349);
        const roundedA = Math.floor((a + 50) / 100) * 100;
        const roundedB = Math.floor((b + 5) / 10) * 10;
        return q(`${a}×${b}≈（ ）（分别四舍五入到整百、整十）`, roundedA * roundedB);
      }
      const roundedA = Math.floor((a + 5) / 10) * 10;
      const roundedB = Math.floor((b + 5) / 10) * 10;
      return q(`${a}×${b}≈（ ）（两个乘数均四舍五入到整十）`, roundedA * roundedB);
    }
    case "mixed-operations": {
      a = n(11, 99);
      b = n(2, 9);
      c = n(11, 99);
      switch (n(0, 5)) {
        case 0:
          c = n(11, 999);
          return q(`${a}×${b}＋${c}＝（ ）`, a * b + c);
        case 1:
          return q(`${a * b}÷${b}＋${c}＝（ ）`, a + c);
        case 2:
          return q(`${b}×(${a}＋${c})＝（ ）`, b * (a + c));
        case 3:
          return q(`${c}＋${a * b}÷${b}＝（ ）`, c + a);
        case 4:
          return q(`(${a}＋${a * (b - 1)})÷${b}＝（ ）`, a);
        default:
          return q(`${a * b * 2}÷(${b}×2)＝（ ）`, a);
      }
    }
    default:
      throw new Error(`unregistered arithmetic type: ${kind}`);
  }
}

export function generateArithmetic(options: ArithmeticOptions): ArithmeticExercise {
  const count = options.count ?? 20;
  let grade = options.grade ?? 0;
  const seed = options.seed ?? Date.now();
  const answers = options.answers ?? false;
  const allowRepeats = options.allowRepeats ?? false;
  const types = options.types ?? [];

  if (count < 1 || count > 1000) {
    throw new Error("count must be between 1 and 1000");
  }
  if (grade < 0) {
    throw new Error("grade must be positive");
  }

  const selected: ArithmeticType[] = [];
  const seenTypes = new Set<string>();

  for (const rawName of types) {
    const name = rawName.trim();
    if (!name) continue;
    const found = ARITHMETIC_CATALOG.find(
      (item) => item.id === name || item.name === name
    );
    if (!found) {
      throw new Error(`unknown arithmetic type "${name}"; use arithmetic_types to list valid types`);
    }
    if (grade === 0) {
      grade = found.grade;
    }
    if (found.grade !== grade) {
      throw new Error(`type ${name} belongs to grade ${found.grade}, not grade ${grade}`);
    }
    if (!seenTypes.has(found.id)) {
      selected.push(found);
      seenTypes.add(found.id);
    }
  }

  if (grade === 0) {
    throw new Error("grade is required for mixed practice; or select a specific type");
  }

  const pool = selected.length > 0 ? selected : getArithmeticTypes(grade);
  if (pool.length === 0) {
    throw new Error(`no arithmetic types available for grade ${grade}`);
  }

  const r = new SeededRandom(seed);
  const shuffledPool = [...pool];
  r.shuffle(shuffledPool);

  const seen = new Set<string>();
  const exhausted = new Set<string>();
  const questions: ArithmeticQuestion[] = [];

  for (let i = 0; i < count; i++) {
    const arithmeticType = shuffledPool[i % shuffledPool.length];
    let question: ArithmeticQuestion | undefined;
    let found = exhausted.has(arithmeticType.id);
    if (found) {
      question = arithmeticCandidate(r, arithmeticType.id);
    }
    for (let attempt = 0; !found && attempt < 10000; attempt++) {
      const candidate = arithmeticCandidate(r, arithmeticType.id);
      if (!seen.has(candidate.text)) {
        question = candidate;
        found = true;
        break;
      }
    }
    if (!found) {
      if (!allowRepeats) {
        throw new Error(
          `cannot generate ${count} distinct questions for ${arithmeticType.id}; reduce count, add types, or set allow_repeats=true`
        );
      }
      exhausted.add(arithmeticType.id);
      question = arithmeticCandidate(r, arithmeticType.id);
    }
    if (!question) {
      question = arithmeticCandidate(r, arithmeticType.id);
    }
    seen.add(question.text);
    const item: ArithmeticQuestion = {
      type: arithmeticType.id,
      text: question.text,
    };
    if (answers && question.answer !== undefined) {
      item.answer = question.answer;
    }
    questions.push(item);
  }

  return {
    grade,
    seed,
    questions,
  };
}

interface CjkFontCandidate {
  path: string;
  family?: string;
}

const SYSTEM_CJK_FONT_CANDIDATES: CjkFontCandidate[] = [
  ...(process.env.ARITHMETIC_FONT_PATH
    ? [{ path: process.env.ARITHMETIC_FONT_PATH, family: process.env.ARITHMETIC_FONT_FAMILY }]
    : []),
  // macOS
  { path: "/System/Library/Fonts/Hiragino Sans GB.ttc", family: "HiraginoSansGB-W3" },
  { path: "/System/Library/Fonts/STHeiti Medium.ttc", family: "STHeitiSC-Medium" },
  { path: "/System/Library/Fonts/PingFang.ttc", family: "PingFangSC-Regular" },
  { path: "/Library/Fonts/Arial Unicode.ttf" },
  // Linux / Alpine (font-noto-cjk)
  { path: "/usr/share/fonts/noto/NotoSansCJK-Regular.ttc", family: "NotoSansCJKsc-Regular" },
  { path: "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc", family: "NotoSansCJKsc-Regular" },
  { path: "/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc", family: "NotoSansCJKsc-Regular" },
  { path: "/usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc", family: "NotoSansCJKsc-Regular" },
  { path: "/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc", family: "WenQuanYiZenHei" },
  { path: "/usr/share/fonts/truetype/wqy/wqy-microhei.ttc", family: "WenQuanYiMicroHei" },
];

export function findCjkFont(customFontPath?: string): CjkFontCandidate | undefined {
  if (customFontPath && fs.existsSync(customFontPath)) {
    return { path: customFontPath };
  }
  for (const candidate of SYSTEM_CJK_FONT_CANDIDATES) {
    if (fs.existsSync(candidate.path)) {
      return candidate;
    }
  }
  return undefined;
}

export function resolveWorksheetTitle(
  exercise: ArithmeticExercise,
  customTitle?: string,
  catalog: ArithmeticType[] = ARITHMETIC_CATALOG
): string {
  if (customTitle && customTitle.trim()) {
    return customTitle.trim();
  }
  const uniqueTypes = new Set(exercise.questions.map((q) => q.type));
  if (uniqueTypes.size === 1) {
    const typeId = exercise.questions[0]?.type;
    const found = catalog.find((t) => t.id === typeId);
    if (found) {
      return `${exercise.grade}年级：${found.name}`;
    }
  }
  return `${exercise.grade}年级：口算综合练习`;
}

export async function fetchArithmeticTypes(
  grade = 0,
  remote: RemoteApiOptions = {}
): Promise<ArithmeticFetchResult<ArithmeticType[]>> {
  const apiBase = (remote.apiBase ?? DEFAULT_CYEAM_API_BASE).replace(/\/+$/, "");
  const fetchFn = remote.fetchImpl ?? fetch;
  const timeoutMs = remote.timeoutMs ?? 5000;

  if (apiBase) {
    try {
      const url = new URL(`${apiBase}/api/arithmetic/types`);
      if (grade > 0) url.searchParams.set("grade", String(grade));
      const res = await fetchFn(url.toString(), {
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.ok) {
        const data = (await res.json()) as ArithmeticType[];
        if (Array.isArray(data)) {
          return { data, source: "remote" };
        }
      }
    } catch {
      // Fall back to local catalog when remote API is unavailable.
    }
  }

  return { data: getArithmeticTypes(grade), source: "local" };
}

export async function fetchArithmeticExercise(
  options: ArithmeticOptions,
  remote: RemoteApiOptions = {}
): Promise<ArithmeticFetchResult<ArithmeticExercise>> {
  const apiBase = (remote.apiBase ?? DEFAULT_CYEAM_API_BASE).replace(/\/+$/, "");
  const fetchFn = remote.fetchImpl ?? fetch;
  const timeoutMs = remote.timeoutMs ?? 8000;

  if (apiBase) {
    try {
      const url = new URL(`${apiBase}/api/arithmetic/generate`);
      if (options.grade !== undefined && options.grade > 0) {
        url.searchParams.set("grade", String(options.grade));
      }
      if (options.count !== undefined) {
        url.searchParams.set("count", String(options.count));
      }
      if (options.seed !== undefined) {
        url.searchParams.set("seed", String(options.seed));
      }
      if (options.answers !== undefined) {
        url.searchParams.set("answers", String(options.answers));
      }
      if (options.allowRepeats !== undefined) {
        url.searchParams.set("allowRepeats", String(options.allowRepeats));
      }
      if (options.types && options.types.length > 0) {
        for (const t of options.types) {
          if (t.trim()) url.searchParams.append("type", t.trim());
        }
      }
      const res = await fetchFn(url.toString(), {
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.ok) {
        const data = (await res.json()) as ArithmeticExercise;
        if (data && Array.isArray(data.questions)) {
          return { data, source: "remote" };
        }
      } else if (res.status >= 400 && res.status < 500) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || `Remote arithmetic API error (${res.status})`);
      }
    } catch (err: any) {
      if (err instanceof Error && !isNetworkOrTimeoutError(err)) {
        throw err;
      }
      // Fall back to local generator on network/timeout errors.
    }
  }

  return { data: generateArithmetic(options), source: "local" };
}

function isNetworkOrTimeoutError(err: Error): boolean {
  const name = err.name || "";
  const msg = err.message || "";
  return (
    name === "TimeoutError" ||
    name === "AbortError" ||
    name === "TypeError" ||
    /fetch failed|network|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|aborted/i.test(msg)
  );
}

export async function renderArithmeticPdf(
  exercise: ArithmeticExercise,
  options: RenderPdfOptions = {}
): Promise<Buffer> {
  const parsed = parseLayout(options.layout ?? "4");
  const title = resolveWorksheetTitle(exercise, options.title, options.catalog);
  const fontCandidate = findCjkFont(options.fontPath);

  // A4 dimensions in PDF points: 595.28 x 841.89
  const pageWidth = 595.28;
  const pageHeight = 841.89;
  const marginX = 34;
  const usableWidth = pageWidth - marginX * 2;
  const colWidth = usableWidth / parsed.columns;

  const totalQuestionPages = Math.max(
    1,
    Math.ceil(exercise.questions.length / parsed.questionsPerPage)
  );
  const includeAnswerSheet =
    Boolean(options.includeAnswerSheet) &&
    exercise.questions.some((q) => q.answer !== undefined && q.answer !== "");

  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4",
      margin: 0,
      autoFirstPage: false,
      info: {
        Title: title,
        Creator: "cyeam-mcp",
      },
    });

    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", (err: Error) => reject(err));

    const applyFont = () => {
      if (fontCandidate) {
        if (fontCandidate.family) {
          doc.font(fontCandidate.path, fontCandidate.family);
        } else {
          doc.font(fontCandidate.path);
        }
      } else {
        doc.font("Helvetica");
      }
    };

    const drawHeader = (headerTitle: string) => {
      applyFont();
      doc.fillColor("#111111").fontSize(17);
      doc.text(headerTitle, marginX, 28, {
        width: usableWidth,
        align: "center",
      });

      doc
        .strokeColor("#222222")
        .lineWidth(1)
        .moveTo(marginX, 58)
        .lineTo(pageWidth - marginX, 58)
        .stroke();
    };

    const drawFooter = (pageNum: number, totalPages: number) => {
      applyFont();
      doc.fillColor("#666666").fontSize(9);
      doc.text(`第 ${pageNum} / ${totalPages} 页`, marginX, pageHeight - 30, {
        width: usableWidth,
        align: "right",
      });
    };

    const startY = 76;
    const rowHeight = parsed.workspace ? 72 : 36;
    let fontSize = 12;
    if (exercise.grade >= 3 || parsed.columns === 5) {
      fontSize = parsed.columns <= 3 ? 11.5 : 10;
    }

    for (let pageIndex = 0; pageIndex < totalQuestionPages; pageIndex++) {
      doc.addPage({ size: "A4", margin: 0 });
      drawHeader(title);

      const pageQuestions = exercise.questions.slice(
        pageIndex * parsed.questionsPerPage,
        (pageIndex + 1) * parsed.questionsPerPage
      );

      applyFont();
      doc.fillColor("#111111").fontSize(fontSize);

      for (let row = 0; row < parsed.rowsPerPage; row++) {
        for (let col = 0; col < parsed.columns; col++) {
          const idx = row * parsed.columns + col;
          if (idx >= pageQuestions.length) break;
          const rawText = pageQuestions[idx].text.replaceAll("（ ）", "（　　）");
          const text = `${idx + 1}. ${rawText}`;
          const x = marginX + col * colWidth;
          const y = startY + row * rowHeight;
          doc.text(text, x, y, {
            width: colWidth - 8,
            lineGap: 2,
          });
        }
      }

      drawFooter(pageIndex + 1, totalQuestionPages);
    }

    if (includeAnswerSheet) {
      const answerCols = 4;
      const answerRows = 25;
      const answersPerPage = answerCols * answerRows;
      const totalAnswerPages = Math.ceil(exercise.questions.length / answersPerPage);
      const ansColWidth = usableWidth / answerCols;

      for (let pageIndex = 0; pageIndex < totalAnswerPages; pageIndex++) {
        doc.addPage({ size: "A4", margin: 0 });
        drawHeader(`${title}（参考答案）`);

        const startIdx = pageIndex * answersPerPage;
        const slice = exercise.questions.slice(startIdx, startIdx + answersPerPage);

        applyFont();
        doc.fillColor("#111111").fontSize(10.5);

        for (let row = 0; row < answerRows; row++) {
          for (let col = 0; col < answerCols; col++) {
            const offset = row * answerCols + col;
            if (offset >= slice.length) break;
            const globalNum = startIdx + offset + 1;
            const ans = slice[offset].answer ?? "";
            const x = marginX + col * ansColWidth;
            const y = startY + row * 28;
            doc.text(`${globalNum}. ${ans}`, x, y, {
              width: ansColWidth - 8,
            });
          }
        }

        drawFooter(pageIndex + 1, totalAnswerPages);
      }
    }

    doc.end();
  });
}
