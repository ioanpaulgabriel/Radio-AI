/**
 * Gemini Managed Agents client.
 * The server only sends user prompts — no inline system instructions.
 */

/* ────────────────────────────────────────────────────────── */
/*  Types                                                      */
/* ────────────────────────────────────────────────────────── */

export interface InteractionOptions {
  prompt: string;
  agentName?: string;
  environmentId?: string;
  previousInteractionId?: string;
  stream?: boolean;
  inlineSources?: Array<{
    type: string;
    content: string;
    target: string;
  }>;
  tools?: Array<{
    type: string;
    [key: string]: unknown;
  }>;
  signal?: AbortSignal;
}

export interface AgentEvent {
  type:
    | "thinking"
    | "text"
    | "tool_call"
    | "tool_result"
    | "interaction"
    | "complete"
    | "error"
    | "done";
  text?: string;
  name?: string;
  arguments?: Record<string, unknown>;
  result?: string;
  interaction?: Record<string, unknown>;
  message?: string;
}

/* ────────────────────────────────────────────────────────── */
/*  Create an interaction                                       */
/* ────────────────────────────────────────────────────────── */
export const API_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";

export async function createInteraction(
  opts: InteractionOptions
): Promise<Response> {
  const agentName = opts.agentName ?? "antigravity-preview-05-2026";

  const payload: Record<string, unknown> = {
    agent: agentName,
    input: [
      {
        type: "text",
        text: opts.prompt,
      },
    ],
    tools: opts.tools ?? [
      { type: "code_execution" },
      { type: "google_search" },
      { type: "url_context" },
    ],
    stream: true,
  };

  // Environment config
  if (opts.environmentId) {
    payload.environment = { env_id: opts.environmentId };
  } else {
    // SECURITY: Never inject GEMINI_API_KEY or x-goog-api-key into the remote
    // bash sandbox. All Gemini TTS, music, metadata, and cover image synthesis
    // runs strictly on the Node server after research/script preparation.
    const envConfig: Record<string, unknown> = {
      type: "remote",
      sources: opts.inlineSources ?? [],
      network: {
        allowlist: [
          { domain: "pypi.org" },
          { domain: "files.pythonhosted.org" },
          { domain: "hacker-news.firebaseio.com" },
          { domain: "news.ycombinator.com" },
          { domain: "api.github.com" },
          { domain: "github.com" },
          { domain: "raw.githubusercontent.com" },
          { domain: "arxiv.org" },
          { domain: "export.arxiv.org" },
        ],
      },
    };
    payload.environment = envConfig;
  }

  if (opts.previousInteractionId) {
    payload.previous_interaction_id = opts.previousInteractionId;
  }

  const apiKey = process.env.GEMINI_API_KEY || process.env.API_KEY || "";
  const response = await fetch(`${API_BASE_URL}/interactions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey,
      "x-server-timeout": "600",
      "Api-Revision": "2026-05-20",
      "x-goog-api-client": "applet-ai-radio/1.0.0",
    },
    body: JSON.stringify(payload),
    signal: opts.signal,
  });

  return response;
}

/* ────────────────────────────────────────────────────────── */
/*  Parse SSE stream                                            */
/* ────────────────────────────────────────────────────────── */

/**
 * Async generator that yields parsed AgentEvent objects from
 * the Gemini Managed Agents SSE stream.
 */
export async function* streamInteraction(
  response: Response
): AsyncGenerator<AgentEvent> {
  const reader = response.body?.getReader();
  if (!reader) {
    console.error(`[streamInteraction] Error: response.body.getReader() is undefined`);
    yield { type: "error", message: "No response body" };
    return;
  }

  const decoder = new TextDecoder();
  let buffer = "";

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }

      buffer += decoder.decode(value, { stream: true });

      // Process complete lines
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? ""; // Keep incomplete line in buffer

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || !trimmed.startsWith("data:")) {
          continue;
        }

        const dataStr = trimmed.slice(5).trim(); // Strip "data:" prefix
        if (!dataStr) continue;
        if (dataStr === "[DONE]") {
          yield { type: "done" };
          return;
        }

        try {
          const data = JSON.parse(dataStr);
          const event = parseAgentEvent(data);
          if (event) {
            yield event;
          }
        } catch (jsonErr: any) {
          console.error(`[streamInteraction] JSON Parse Error:`, jsonErr.message);
          continue;
        }
      }
    }

    buffer += decoder.decode();
    const trailing = buffer.trim();
    if (trailing.startsWith("data:")) {
      const dataStr = trailing.slice(5).trim();
      if (dataStr && dataStr !== "[DONE]") {
        try {
          const event = parseAgentEvent(JSON.parse(dataStr));
          if (event) yield event;
        } catch {
          // ignore trailing parse error
        }
      }
    }
  } catch (err: any) {
    if (err?.name === "AbortError") {
      throw err;
    }
    console.error(`[streamInteraction] Exception caught in read loop:`, err);
    yield { type: "error", message: `Stream read exception: ${err.message}` };
  } finally {
    reader.releaseLock();
  }
}

/* ────────────────────────────────────────────────────────── */
/*  Parse a single raw SSE event into a frontend-friendly fmt  */
/* ────────────────────────────────────────────────────────── */

function extractTextFromParts(value: unknown, thinkingOnly = false): { text: string; isThinking: boolean } {
  let extractedText = "";
  let isThinking = thinkingOnly;

  if (typeof value === "string") {
    return { text: value, isThinking };
  }

  if (Array.isArray(value)) {
    for (const part of value) {
      if (part && typeof part === "object") {
        const partObj = part as Record<string, unknown>;
        if (partObj.type === "thought") {
          isThinking = true;
          if (typeof partObj.text === "string") {
            extractedText += partObj.text;
          } else if (typeof partObj.thought === "string") {
            extractedText += partObj.thought;
          }
        } else if (partObj.type === "text" && typeof partObj.text === "string") {
          extractedText += partObj.text;
        } else if (typeof partObj.text === "string") {
          extractedText += partObj.text;
        } else if (typeof partObj.thought === "string") {
          extractedText += partObj.thought;
          isThinking = true;
        }
      } else if (typeof part === "string") {
        extractedText += part;
      }
    }
    return { text: extractedText, isThinking };
  }

  if (value && typeof value === "object") {
    const cObj = value as Record<string, unknown>;
    if (cObj.type === "thought") {
      isThinking = true;
      if (typeof cObj.text === "string") {
        extractedText = cObj.text;
      } else if (typeof cObj.thought === "string") {
        extractedText = cObj.thought;
      }
    } else if (cObj.type === "text" && typeof cObj.text === "string") {
      extractedText = cObj.text;
    } else if (typeof cObj.text === "string") {
      extractedText = cObj.text;
    } else if (typeof cObj.thought === "string") {
      extractedText = cObj.thought;
      isThinking = true;
    }
  }

  return { text: extractedText, isThinking };
}

function serializeResultValue(resultVal: unknown): string {
  if (typeof resultVal === "string") return resultVal;
  if (Array.isArray(resultVal)) {
    const textParts = resultVal
      .map((item) => {
        if (typeof item === "string") return item;
        if (item && typeof item === "object" && typeof (item as any).text === "string") {
          return (item as any).text;
        }
        return JSON.stringify(item);
      })
      .filter(Boolean);
    return textParts.join("\n") || JSON.stringify(resultVal);
  }
  if (typeof resultVal === "object" && resultVal !== null) {
    return JSON.stringify(resultVal);
  }
  return String(resultVal);
}

function parseStepPayload(payload: Record<string, unknown>): AgentEvent | null {
  const stepType = typeof payload.type === "string" ? payload.type : undefined;

  // 1. Tool Call results (function_result, code_execution_result, google_search_result, url_context_result, etc.)
  const isResultStep =
    stepType === "function_result" ||
    stepType === "code_execution_result" ||
    stepType === "google_search_result" ||
    stepType === "url_context_result" ||
    stepType === "mcp_server_tool_result" ||
    stepType === "file_search_result";

  const resultVal = payload.result !== undefined ? payload.result : payload.response;
  if (isResultStep || (resultVal !== undefined && resultVal !== null)) {
    if (resultVal === undefined || resultVal === null) {
      return null;
    }
    return {
      type: "tool_result",
      name: (payload.name as string | undefined) || stepType,
      result: serializeResultValue(resultVal),
    };
  }

  // 2. Tool Calls (function_call, code_execution_call, google_search_call, url_context_call, etc.)
  const isCallStep =
    stepType === "function_call" ||
    stepType === "code_execution_call" ||
    stepType === "google_search_call" ||
    stepType === "url_context_call" ||
    stepType === "mcp_server_tool_call" ||
    stepType === "file_search_call";

  let argumentsObj =
    (payload.arguments as Record<string, unknown> | undefined) ||
    ((payload.call as any)?.arguments as Record<string, unknown> | undefined);

  if (!argumentsObj && isCallStep) {
    const extraArgs: Record<string, unknown> = {};
    if (payload.code !== undefined) extraArgs.code = payload.code;
    if (payload.language !== undefined) extraArgs.language = payload.language;
    if (payload.queries !== undefined) extraArgs.queries = payload.queries;
    if (payload.urls !== undefined) extraArgs.urls = payload.urls;
    if (Object.keys(extraArgs).length > 0) {
      argumentsObj = extraArgs;
    }
  }

  const callName =
    (payload.name as string | undefined) ||
    ((payload.call as any)?.name as string | undefined) ||
    (isCallStep ? stepType : undefined);

  if (callName && (argumentsObj && Object.keys(argumentsObj).length > 0)) {
    return {
      type: "tool_call",
      name: callName,
      arguments: argumentsObj,
    };
  }

  // 3. Text & Reasoning / Thinking content
  let extractedText = "";
  let isThinking =
    stepType === "thought_summary" ||
    stepType === "thinking" ||
    stepType === "thought" ||
    stepType === "thought_delta" ||
    stepType === "reasoning";

  if (typeof payload.text === "string") {
    extractedText = payload.text;
  } else if (typeof payload.thought === "string") {
    extractedText = payload.thought;
    isThinking = true;
  } else if (payload.summary !== undefined && payload.summary !== null) {
    const parsedSummary = extractTextFromParts(payload.summary, true);
    extractedText = parsedSummary.text;
    isThinking = true;
  }

  if (payload.content !== undefined && payload.content !== null) {
    const parsedContent = extractTextFromParts(payload.content, isThinking);
    if (parsedContent.text) {
      extractedText = extractedText ? `${extractedText}${parsedContent.text}` : parsedContent.text;
    }
    if (parsedContent.isThinking) {
      isThinking = true;
    }
  }

  if (extractedText) {
    return {
      type: isThinking ? "thinking" : "text",
      text: extractedText,
    };
  }

  return null;
}

function parseAgentEvent(
  event: Record<string, unknown>
): AgentEvent | null {
  const eventType = event.event_type as string | undefined;

  if (
    eventType === "interaction.created" ||
    eventType === "interaction.start" ||
    eventType === "interaction.status_update" ||
    eventType === "interaction.in_progress"
  ) {
    const nestedData = event.data as Record<string, unknown> | undefined;
    return {
      type: "interaction",
      interaction:
        (event.interaction as Record<string, unknown>) ??
        (nestedData?.interaction as Record<string, unknown>) ??
        event,
    };
  }

  if (eventType === "step.start") {
    const step = event.step as Record<string, unknown> | undefined;
    if (!step || typeof step !== "object") return null;
    return parseStepPayload(step);
  }

  if (eventType === "step.delta") {
    const delta = event.delta as Record<string, unknown> | undefined;
    if (!delta || typeof delta !== "object") return null;
    return parseStepPayload(delta);
  }

  if (eventType === "step.stop") {
    return null;
  }

  // Interaction complete
  if (eventType === "interaction.completed" || eventType === "interaction.complete") {
    return {
      type: "complete",
      interaction: (event.interaction as Record<string, unknown>) ?? {},
    };
  }

  // Error events from stream
  if (eventType === "error" || eventType === "interaction.failed") {
    const errObj = event.error as Record<string, unknown> | undefined;
    const message =
      (typeof errObj?.message === "string" ? errObj.message : undefined) ||
      (typeof event.message === "string" ? event.message : undefined) ||
      "Interaction stream error";
    return {
      type: "error",
      message,
    };
  }

  return null;
}
