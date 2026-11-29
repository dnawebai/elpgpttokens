/**
 * ELP AI Gateway — routing categories and data minimisation.
 *
 * Routing categories are INTERNAL aliases (`elp-<category>`) onto the
 * gateway's existing routing axes. They are not claims that any provider
 * serves a particular proprietary model. Capability gates (vision, tools,
 * structured output, context window) are applied automatically by the router
 * from the request itself, so a category only chooses the ranking preset.
 */

export const ROUTING_CATEGORIES: Record<string, { model: string; description: string }> = {
  'elp-auto': { model: 'auto', description: 'Best available eligible model (balanced).' },
  'elp-fast': { model: 'auto:fast', description: 'Lowest latency.' },
  'elp-reasoning': { model: 'auto:smart', description: 'Strongest reasoning models first.' },
  'elp-coding': { model: 'auto:smart', description: 'Strongest models; the router also detects code tasks.' },
  'elp-research': { model: 'auto:smart', description: 'Strongest models. Inference only: no live web data is implied.' },
  'elp-legal': { model: 'auto:smart', description: 'Strongest models. Citations must still be verified against authoritative sources.' },
  'elp-document-analysis': { model: 'auto:smart', description: 'Strongest models; long-context gate applies automatically.' },
  'elp-structured-output': { model: 'auto:reliable', description: 'Most reliable models; send response_format to require JSON support.' },
  'elp-long-context': { model: 'auto:smart', description: 'Strongest models; context-window gate applies from the prompt size.' },
  'elp-multilingual': { model: 'auto:smart', description: 'Strongest models.' },
  'elp-vision': { model: 'auto', description: 'Vision gate applies automatically when images are attached.' },
  'elp-agent': { model: 'auto:reliable', description: 'Most reliable models; tool-calling gate applies when tools are sent.' },
};

/** Map an `elp-<category>` model to the gateway's routing string. */
export function resolveRoutingCategory(model: unknown): string | null {
  if (typeof model !== 'string') return null;
  return ROUTING_CATEGORIES[model.trim().toLowerCase()]?.model ?? null;
}

/** Glob match for model allowlists: `*` matches any run of characters. */
export function modelAllowed(model: string, patterns: string[] | null): boolean {
  if (!patterns || patterns.length === 0) return true;
  const m = model.trim().toLowerCase();
  return patterns.some(p => {
    const re = new RegExp('^' + p.trim().toLowerCase().replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$');
    return re.test(m);
  });
}

// ── PII redaction ──────────────────────────────────────────────────────────

const PII_PATTERNS: Array<[RegExp, string]> = [
  [/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[EMAIL]'],
  // Card numbers (13–19 digits with optional separators).
  [/\b(?:\d[ -]?){12,18}\d\b/g, '[CARD_OR_ACCOUNT]'],
  // IBAN.
  [/\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){2,7}(?:[ ]?[A-Z0-9]{1,3})?\b/g, '[IBAN]'],
  // US SSN / Canadian SIN.
  [/\b\d{3}[- ]\d{2}[- ]\d{4}\b/g, '[SSN]'],
  [/\b\d{3}[- ]\d{3}[- ]\d{3}\b/g, '[SIN]'],
  // Phone numbers (international or North American).
  [/(?:\+\d{1,3}[ .-]?)?\(?\d{3}\)?[ .-]?\d{3}[ .-]?\d{4}\b/g, '[PHONE]'],
];

export function redactText(text: string): { text: string; count: number } {
  let count = 0;
  let out = text;
  for (const [re, label] of PII_PATTERNS) {
    out = out.replace(re, () => { count += 1; return label; });
  }
  return { text: out, count };
}

function redactContent(content: unknown, counter: { n: number }): unknown {
  if (typeof content === 'string') {
    const r = redactText(content);
    counter.n += r.count;
    return r.text;
  }
  if (Array.isArray(content)) {
    return content.map(part => {
      if (part && typeof part === 'object') {
        const p = part as Record<string, unknown>;
        if (typeof p.text === 'string') {
          const r = redactText(p.text);
          counter.n += r.count;
          return { ...p, text: r.text };
        }
        if (p.content !== undefined) return { ...p, content: redactContent(p.content, counter) };
      }
      return part;
    });
  }
  return content;
}

/**
 * Redact obvious personal identifiers from an OpenAI chat, Anthropic
 * messages or Responses request body in place. Returns how many values were
 * replaced. This is data minimisation, not anonymisation: names and free-text
 * identifiers are NOT removed, so confidential documents still must not go to
 * an unapproved provider.
 */
export function redactRequestBody(body: Record<string, unknown>): number {
  const counter = { n: 0 };
  if (Array.isArray(body.messages)) {
    body.messages = (body.messages as Array<Record<string, unknown>>).map(m =>
      m && typeof m === 'object' ? { ...m, content: redactContent(m.content, counter) } : m);
  }
  if (body.system !== undefined) body.system = redactContent(body.system, counter);
  if (body.instructions !== undefined) body.instructions = redactContent(body.instructions, counter);
  if (body.input !== undefined) {
    if (Array.isArray(body.input)) {
      body.input = (body.input as unknown[]).map(item =>
        item && typeof item === 'object' && 'content' in (item as object)
          ? { ...(item as Record<string, unknown>), content: redactContent((item as Record<string, unknown>).content, counter) }
          : redactContent(item, counter));
    } else {
      body.input = redactContent(body.input, counter);
    }
  }
  if (typeof body.prompt === 'string') body.prompt = redactContent(body.prompt, counter);
  return counter.n;
}
