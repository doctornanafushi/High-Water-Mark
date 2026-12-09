// 画像判定のプロバイダ。今はGeminiだけ。Claudeを足すときはここに関数を1つ追加する
//   入力：画像ファイルのパス
//   出力：schema.ts の Judgement（どのプロバイダでも同じ形）
import { GoogleGenAI, ThinkingLevel, type GenerateContentConfig } from "@google/genai";
import Anthropic from "@anthropic-ai/sdk";
import { readFileSync } from "node:fs";
import { extname } from "node:path";
import { JUDGEMENT_SCHEMA, PROMPT, type Judgement } from "./schema.js";

export interface Provider {
  name: string;  // 例: "gemini"
  model: string; // 例: "gemini-2.5-flash"
  judge(imagePath: string): Promise<Judgement>;
}

// 拡張子ではなくファイルの先頭バイト（マジックナンバー）で画像の種類を判定する。
// .png なのに中身がJPEG、のようなファイルが混ざっていても正しく送れる
function mimeType(path: string): string {
  const b = readFileSync(path).subarray(0, 12);
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8) return "image/jpeg";
  if (b.subarray(0, 4).toString() === "RIFF" && b.subarray(8, 12).toString() === "WEBP") return "image/webp";
  if (b.subarray(4, 12).toString().startsWith("ftypavif")) return "image/avif";
  // 判定できなければ拡張子で推測
  const ext = extname(path).toLowerCase();
  return ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : "image/jpeg";
}

// モデルの返答からJSONを取り出す（Gemmaなどスキーマ指定が使えないモデル用）
function extractJson(text: string): Judgement {
  const cleaned = text.replace(/```(?:json)?/g, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end < 0) throw new Error(`JSONが見つかりません: ${text.slice(0, 200)}`);
  const obj = JSON.parse(cleaned.slice(start, end + 1));
  for (const k of JUDGEMENT_SCHEMA.required) {
    if (!(k in obj)) throw new Error(`JSONに ${k} がありません`);
  }
  return obj as Judgement;
}

export function geminiProvider(modelOverride?: string): Provider {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error(".env に GEMINI_API_KEY を設定してください");
  // モデル名は .env の GEMINI_MODEL で変えられる。使えるモデルは AI Studio で確認すること
  const model = modelOverride ?? process.env.GEMINI_MODEL ?? "gemini-3.8-flash";
  const isGemma = model.startsWith("gemma");
  // 1リクエストの待ち時間の上限。これを超えたら打ち切って再試行する（固まるのを防ぐ）
  const timeoutMs = Number(process.env.GEMINI_TIMEOUT_MS ?? 90_000);
  const ai = new GoogleGenAI({ apiKey, httpOptions: { timeout: timeoutMs } });

  // 考える量。LOWにすると速くなる（MINIMAL / LOW / MEDIUM / HIGH）
  const level = (process.env.GEMINI_THINKING ?? "LOW").toUpperCase() as keyof typeof ThinkingLevel;

  const config: GenerateContentConfig = isGemma
    ? { temperature: 0 } // Gemmaはスキーマ指定と思考設定に未対応なので、プロンプトでJSONを指示する
    : {
        responseMimeType: "application/json",
        responseJsonSchema: JUDGEMENT_SCHEMA, // スキーマ通りのJSONで返させる
        temperature: 0,
        thinkingConfig: { thinkingLevel: ThinkingLevel[level] },
      };
  const prompt = isGemma
    ? `${PROMPT}\n\nReturn ONLY one JSON object (no markdown) that matches this JSON Schema:\n${JSON.stringify(JUDGEMENT_SCHEMA)}`
    : PROMPT;

  return {
    name: "gemini",
    model,
    async judge(imagePath) {
      const res = await ai.models.generateContent({
        model,
        contents: [
          {
            role: "user",
            parts: [
              { inlineData: { mimeType: mimeType(imagePath), data: readFileSync(imagePath).toString("base64") } },
              { text: prompt },
            ],
          },
        ],
        config,
      });
      if (!res.text) throw new Error("Geminiから応答がありませんでした");
      return isGemma ? extractJson(res.text) : (JSON.parse(res.text) as Judgement);
    },
  };
}

// Claude：構造化出力（output_config.format）でスキーマ通りのJSONを返させる
//   ※ 最近のモデルは tool_choice でツールを強制する方法が使えないため、こちらを使う
export function claudeProvider(modelOverride?: string): Provider {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error(".env に ANTHROPIC_API_KEY を設定してください");
  const model = modelOverride ?? process.env.CLAUDE_MODEL ?? "claude-sonnet-5-5";
  const client = new Anthropic({ apiKey, timeout: 90_000 });
  // Claudeの構造化出力は「余計なキーを許さない」指定が必要
  const schema = { ...JUDGEMENT_SCHEMA, additionalProperties: false };
  return {
    name: "claude",
    model,
    async judge(imagePath) {
      const media = mimeType(imagePath) as "image/jpeg" | "image/png" | "image/webp";
      const res = await client.messages.create({
        model,
        max_tokens: 2048,
        output_config: { format: { type: "json_schema", schema }, effort: "low" },
        messages: [{
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: media, data: readFileSync(imagePath).toString("base64") } },
            { type: "text", text: PROMPT },
          ],
        }],
      });
      const text = res.content.filter((c) => c.type === "text").map((c) => (c as { text: string }).text).join("");
      if (!text) throw new Error(`Claudeから応答がありませんでした（stop_reason: ${res.stop_reason}）`);
      return JSON.parse(text) as Judgement;
    },
  };
}

// "gemini:gemini-3.8-flash" や "claude:claude-sonnet-5-5" の形で指定する（モデル名だけでもよい）
export function getProvider(spec = process.env.PROVIDER ?? "gemini"): Provider {
  const [name, model] = spec.includes(":") ? spec.split(":") : [spec, undefined];
  if (name === "gemini" || name === "gemma") return geminiProvider(model);
  if (name === "claude") return claudeProvider(model);
  throw new Error(`未対応のプロバイダ: ${spec}`);
}

// 無料枠のレート制限（429）に当たったら待ってやり直す
export async function withRetry<T>(fn: () => Promise<T>, tries = 4): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (e) {
      const msg = String((e as Error).message ?? e);
      const retryable =
        msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED") || msg.includes("503") ||
        msg.includes("UNAVAILABLE") || msg.includes("overloaded") || msg.includes("529") ||
        /timeout|timed out|aborted/i.test(msg);
      if (!retryable || i >= tries - 1) throw e;
      const wait = 15_000 * (i + 1);
      console.log(`  一時的なエラー（${msg.slice(0, 60)}）。${wait / 1000}秒待って再試行します…`);
      await new Promise((r) => setTimeout(r, wait));
    }
  }
}
