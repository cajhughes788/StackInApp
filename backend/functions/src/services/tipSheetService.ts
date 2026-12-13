import Anthropic from "@anthropic-ai/sdk"
import { TipSheetResultSchema, type TipSheetRequest, type TipSheetResult } from "@shared/tipSheet"
import { ANTHROPIC_API_KEY } from "../secrets"

// Reads a tip-out sheet screenshot (a restaurant's nightly sales and tip-out
// summary) into numbers. Claude only copies what's printed; it adds nothing
// up. The app does the math (shared/tipSheet.ts) and checks the result. The
// pictures are sent once and never stored here.

// Every number is saved without a review step, so this uses the stronger
// reader rather than the voice model.
export const TIP_SHEET_MODEL = "claude-sonnet-5-5"

function nullable(schema: Record<string, unknown>) {
  return { anyOf: [schema, { type: "null" }] }
}

const OUTPUT_SCHEMA = {
  type: "object",
  properties: {
    isTipSheet: { type: "boolean" },
    sheet: nullable({
      type: "object",
      properties: {
        date: nullable({ type: "string" }),
        sales: nullable({ type: "number" }),
        chargeTips: nullable({ type: "number" }),
        cashTips: nullable({ type: "number" }),
        lines: {
          type: "array",
          items: {
            type: "object",
            properties: {
              name: { type: "string" },
              employeeId: nullable({ type: "string" }),
              chargeTips: { type: "number" },
              cashTips: { type: "number" },
            },
            required: ["name", "employeeId", "chargeTips", "cashTips"],
            additionalProperties: false,
          },
        },
      },
      required: ["date", "sales", "chargeTips", "cashTips", "lines"],
      additionalProperties: false,
    }),
  },
  required: ["isTipSheet", "sheet"],
  additionalProperties: false,
}

const SYSTEM_PROMPT = [
  "You read screenshots of a restaurant's nightly tip-out sheet and copy the numbers exactly as printed.",
  "A sheet has the night's totals (date, total sales, charge or credit card tips, cash tips) and a list of employees, each with the charge tips and cash tips they were given.",
  "Rules:",
  "- Copy numbers exactly. Never add, estimate or round. Drop $ signs and thousands commas: \"$4,744.75\" is 4744.75.",
  "- date: the sheet's date as YYYY-MM-DD (a US sheet's 12/06/2026 is 2026-12-06), or null if none is shown.",
  "- sales: the total sales for the night, or null if not shown. chargeTips / cashTips: the night's totals, or null if not shown.",
  "- lines: every employee row you can fully read, in order. name: the person's name without the number. employeeId: the number or code printed with the name (\"Cajetan Hughes (HHC12391)\" → name \"Cajetan Hughes\", employeeId \"HHC12391\"), or null.",
  "- A row cut off by the edge of the screenshot, or hidden behind browser buttons so a name or amount can't be read for sure, is left out. Never guess a digit.",
  "- Several screenshots are parts of the same sheet scrolled down: list each employee once.",
  "- A blank amount is 0.",
  "- If the pictures aren't a tip-out or sales summary, isTipSheet is false and sheet is null.",
].join("\n")

let client: Anthropic | null = null
function getClient(): Anthropic {
  if (client) return client
  const apiKey = ANTHROPIC_API_KEY.value()
  if (!apiKey) throw new Error("tipSheet: ANTHROPIC_API_KEY is not set")
  // Pictures take longer to read than spoken words.
  client = new Anthropic({ apiKey, maxRetries: 1, timeout: 40_000 })
  return client
}

const NOT_A_SHEET: TipSheetResult = { isTipSheet: false, sheet: null }

export async function readTipSheet(request: TipSheetRequest): Promise<TipSheetResult> {
  return readTipSheetWith(getClient(), request)
}

export async function readTipSheetWith(anthropic: Anthropic, request: TipSheetRequest): Promise<TipSheetResult> {
  let response: Anthropic.Message
  try {
    response = await anthropic.messages.create({
      model: TIP_SHEET_MODEL,
      max_tokens: 4096,
      thinking: { type: "disabled" },
      output_config: { effort: "low", format: { type: "json_schema", schema: OUTPUT_SCHEMA } },
      system: [{ type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
      messages: [
        {
          role: "user",
          content: [
            ...request.images.map((image) => ({
              type: "image" as const,
              source: { type: "base64" as const, media_type: image.mediaType, data: image.data },
            })),
            {
              type: "text" as const,
              text: request.images.length > 1 ? "Read this tip-out sheet (the screenshots are one sheet, top to bottom)." : "Read this tip-out sheet.",
            },
          ],
        },
      ],
    })
  } catch (error) {
    if (error instanceof Anthropic.APIError) {
      console.error("tipSheet: API error", { status: error.status, message: error.message })
    } else {
      console.error("tipSheet: request failed", error)
    }
    throw new Error("tipSheet: no usable reply")
  }

  if (response.stop_reason === "refusal") return NOT_A_SHEET
  if (response.stop_reason !== "end_turn") {
    console.warn("tipSheet: unexpected stop reason", { stopReason: response.stop_reason })
    throw new Error("tipSheet: no usable reply")
  }
  const text = response.content.find((block) => block.type === "text")
  if (!text || text.type !== "text") return NOT_A_SHEET

  let raw: unknown
  try {
    raw = JSON.parse(text.text)
  } catch {
    console.warn("tipSheet: reply wasn't JSON")
    return NOT_A_SHEET
  }
  const parsed = TipSheetResultSchema.safeParse(raw)
  if (!parsed.success) {
    // Names and amounts stay out of the logs.
    console.warn("tipSheet: reply didn't match", { issues: parsed.error.issues.map((i) => i.path.join(".")) })
    return NOT_A_SHEET
  }
  if (!parsed.data.isTipSheet || !parsed.data.sheet) return NOT_A_SHEET
  return parsed.data
}
