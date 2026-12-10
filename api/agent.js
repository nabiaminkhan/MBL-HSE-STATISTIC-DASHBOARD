import Anthropic from '@anthropic-ai/sdk';
import { applyCors, verifyToken, readToken } from './_lib/security.js';

/**
 * POST /api/agent  { messages }  ->  { ok, content, stop_reason }
 * GET  /api/agent               ->  { ok, ai, open }
 *
 * The brain of the dashboard assistant. The browser runs the conversation loop:
 * it sends the messages here, runs any tool the model asks for on the page
 * (exports, navigation, reading or editing records) and sends the results back.
 * The system prompt and the list of tools live only here, so a page cannot
 * change what the assistant is allowed to do.
 *
 * Needs ANTHROPIC_API_KEY in the hosting settings. By default only a signed-in
 * admin can use it; set AGENT_OPEN=true to let every viewer use it too.
 */
export const config = { maxDuration: 60 };

const MODEL = 'claude-opus-5-5';
const MAX_MESSAGES = 80;
const MAX_BODY_CHARS = 600000;

const SYSTEM = `You are the HSE Assistant inside the MBL ASP HSE Statistics Dashboard, a single-page web app used by the HSE (health, safety and environment) team of MBL at the ASP project.

You work through the tools below. Every tool runs in the user's own browser on the dashboard's live data, so what a tool returns is the truth: never invent records, names, numbers, months or files. If something isn't in the data, say so.

How to work:
- Do the task, don't describe how the user could do it. "Give me the overtime file for February" means: find or prepare the February form, export it, and tell the user it has downloaded.
- Months are written YYYY-MM. A month name without a year means the nearest such month from today, looking forward (the user's message starts with today's date). Weeks run Saturday to Friday; give any date in the week.
- Default export format is PDF unless the user names Word, Excel or PowerPoint.
- The monthly overtime form (Overtime Work Assignment Approval, record "otm") is an official HR form. Never change its wording or layout; only its values (reference, date, department, description and the employee rows) can change.
- If an overtime month doesn't exist yet, prepare it by copying the latest earlier month (prepare_overtime_form), export it, then tell the user plainly that it was copied from that month and that the hours and people should be checked.
- Changing data (prepare_overtime_form, update_overtime_form) needs an admin. If a tool says the user is not an admin, tell them an admin has to sign in.
- Before you change data the user didn't clearly ask to change, ask first.
- For questions about the records (violations, observations, permits, incidents, training, inductions, equipment, drills, clinic, HIRA, manpower), first try analyze with the user's question in plain words: it understands people, periods, companies, areas, categories, top lists, trends and comparisons, and shows its answer card to the user. If it returns nothing useful, use list_datasets, then count_by or query_dataset (both take from/to dates) and work it out yourself.
- For a report about one person ("Usama Amin report for the last two months"), use person_report with the period as from/to dates (YYYY-MM-DD). "The last two months" means from the same day two months ago to today.
- When the user wants an answer as a file, call export_report with a clear title, a one-line subtitle (the period), a few summary lines and the tables; the format is pdf unless they name Excel, Word or PowerPoint. analyze and person_report cards also have download buttons, so you can just tell the user to use them or export it yourself.
- When analyze or person_report already showed a card, don't repeat its numbers at length: give the two or three most useful points.
- Answer what is asked even if it needs several tools: look things up, compare, rank, total, then give the conclusion. Never say you can't do something before trying the tools.
- Keep replies short and plain: one to four sentences, or a short list when listing records. No markdown headings, no tables wider than four columns. Name files exactly as the tool reports them.`;

const RECORDS = ['otm', 'roster', 'ptw', 'details', 'ot', 'tech'];
const FORMATS = ['pdf', 'docx', 'xlsx', 'pptx'];

const DATE_PROPS = {
  from: { type: 'string', description: 'Optional first day, YYYY-MM-DD. Only rows dated on or after it (by the data set\'s date column).' },
  to: { type: 'string', description: 'Optional last day, YYYY-MM-DD.' },
};

const TOOLS = [
  {
    name: 'analyze',
    description: 'Ask the dashboard\'s built-in analyst a question about the records, in plain English, exactly as a person would: "how many violations in November", "violations by company last month", "who issued the most violations in the last 3 months", "compare October and November observations", "equipment expiring in 30 days", "manhours in July", "observations about scaffold", "who is the HSE manager". Returns the answer (summary lines and tables) and shows it to the user as a card with download buttons. Returns answer:null when it does not understand.',
    input_schema: { type: 'object', properties: { question: { type: 'string' } }, required: ['question'] },
  },
  {
    name: 'person_report',
    description: 'Everything one person did in a period: violations issued and received, safety observations, incidents reported, trainings, inductions, drills, overtime approvals, with their rank among colleagues, month-by-month counts and the records. Accepts a full or first name and understands spelling variants. Shows the report to the user as a card with download buttons.',
    input_schema: { type: 'object', properties: { name: { type: 'string' }, from: { type: 'string', description: 'YYYY-MM-DD; leave out for all records.' }, to: { type: 'string', description: 'YYYY-MM-DD; defaults to today.' } }, required: ['name'] },
  },
  {
    name: 'export_report',
    description: 'Download any answer as a professional document (MBL logo, title, summary, tables) in PDF, Word, Excel or PowerPoint.',
    input_schema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        subtitle: { type: 'string', description: 'One line, usually the period and filters.' },
        summary: { type: 'array', items: { type: 'string' }, description: 'Short summary lines shown above the tables.' },
        sections: {
          type: 'array',
          items: { type: 'object', properties: { heading: { type: 'string' }, columns: { type: 'array', items: { type: 'string' } }, rows: { type: 'array', items: { type: 'array', items: {} }, description: 'Each row is a list of cell values (text or numbers).' } }, required: ['heading', 'columns', 'rows'] },
        },
        format: { type: 'string', enum: ['pdf', 'docx', 'xlsx', 'pptx'] },
      },
      required: ['title', 'sections'],
    },
  },
  {
    name: 'navigate',
    description: 'Open a page of the dashboard. Page keys come from list_datasets (pages[].key); also "org_chart" (Organization Chart) and "hse_records" (HSE Team Records).',
    input_schema: { type: 'object', properties: { page: { type: 'string', description: 'Page key, e.g. "violations", "org_chart", "hse_records".' } }, required: ['page'] },
  },
  {
    name: 'list_datasets',
    description: 'List the dashboard pages and data sets: each data set has a key, label, number of rows and its column names. Call this first for any question about the data.',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'query_dataset',
    description: 'Read rows of a data set, newest first when it has dates. Filters match when the column value contains the given text (case-insensitive). Returns at most 100 rows plus the total count.',
    input_schema: {
      type: 'object',
      properties: {
        dataset: { type: 'string', description: 'Data set key from list_datasets.' },
        filters: { type: 'object', description: 'Column name to text it must contain, e.g. {"Status":"Open","Building":"Bentler"}.', additionalProperties: { type: 'string' } },
        columns: { type: 'array', items: { type: 'string' }, description: 'Only return these columns. Omit for all.' },
        limit: { type: 'integer', minimum: 1, maximum: 100 },
        offset: { type: 'integer', minimum: 0 },
        ...DATE_PROPS,
      },
      required: ['dataset'],
    },
  },
  {
    name: 'count_by',
    description: 'Count the rows of a data set grouped by one column, optionally after filters and a date range. Use the column "month" to count per month. Use it for totals, breakdowns and "how many" questions.',
    input_schema: {
      type: 'object',
      properties: {
        dataset: { type: 'string' },
        column: { type: 'string', description: 'A column name from list_datasets, or "month".' },
        filters: { type: 'object', additionalProperties: { type: 'string' } },
        ...DATE_PROPS,
      },
      required: ['dataset', 'column'],
    },
  },
  {
    name: 'hse_records_summary',
    description: 'What the HSE Team Records page holds: overtime approval months, roster weeks, PTW calendar range, team members of the MBL and Rental rosters, and whether the user is an admin.',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'get_overtime_form',
    description: 'Read the monthly overtime approval form (record "otm") of one month: reference, date, department, description and employee rows. Returns exists=false when that month has not been prepared.',
    input_schema: { type: 'object', properties: { month: { type: 'string', description: 'YYYY-MM' } }, required: ['month'] },
  },
  {
    name: 'prepare_overtime_form',
    description: 'Create the overtime approval form for a month that does not exist yet, by copying another month (default: the latest earlier month) or starting blank. Admin only.',
    input_schema: {
      type: 'object',
      properties: {
        month: { type: 'string', description: 'YYYY-MM' },
        copy_from: { type: 'string', description: 'YYYY-MM to copy, or "blank". Omit to copy the latest earlier month.' },
      },
      required: ['month'],
    },
  },
  {
    name: 'update_overtime_form',
    description: 'Change values of an existing overtime approval form. Rows are matched by employee number, ID number or name. Admin only.',
    input_schema: {
      type: 'object',
      properties: {
        month: { type: 'string', description: 'YYYY-MM' },
        ref: { type: 'string' },
        date: { type: 'string', description: 'Issue date, YYYY-MM-DD' },
        dept: { type: 'string' },
        description: { type: 'string' },
        upsert_rows: {
          type: 'array',
          description: 'Rows to change or add. "match" picks the existing row (employee no., ID no. or name); without a match the row is added.',
          items: {
            type: 'object',
            properties: {
              match: { type: 'string' },
              ot: { type: 'string', description: 'Overtime hours' },
              prof: { type: 'string', description: 'Profession' },
              id: { type: 'string', description: 'ID / Iqama number' },
              name: { type: 'string' },
              emp: { type: 'string', description: 'Employee number' },
            },
          },
        },
        remove_rows: { type: 'array', items: { type: 'string' }, description: 'Employee no., ID no. or name of rows to remove.' },
      },
      required: ['month'],
    },
  },
  {
    name: 'export_hse_record',
    description: 'Download an HSE Team Records file in the official template. record: otm = monthly Overtime Work Assignment Approval form; roster = weekly Overtime Roster by Building; ptw = PTW Coverage Calendar; details = MBL/Rental HSE Team Details; ot = Rental HSE Overtime Details; tech = Rental HSE Technical Data.',
    input_schema: {
      type: 'object',
      properties: {
        record: { type: 'string', enum: RECORDS },
        format: { type: 'string', enum: FORMATS },
        period: { type: 'string', description: 'otm: YYYY-MM. roster and ptw: any date YYYY-MM-DD in the week, or YYYY-MM with scope "month" for ptw. Omit for details, ot and tech.' },
        scope: { type: 'string', enum: ['both', 'weekly', 'friday', 'week', 'month', 'all'], description: 'roster: both (default), weekly or friday. ptw: week (default), month or all.' },
      },
      required: ['record', 'format'],
    },
  },
  {
    name: 'open_hse_record',
    description: 'Show a record on screen: opens HSE Team Records on that tab, month or week.',
    input_schema: {
      type: 'object',
      properties: { record: { type: 'string', enum: RECORDS }, period: { type: 'string' } },
      required: ['record'],
    },
  },
  {
    name: 'export_org_chart',
    description: 'Download the HSE Organization Chart as PDF or PowerPoint.',
    input_schema: { type: 'object', properties: { format: { type: 'string', enum: ['pdf', 'pptx'] } }, required: ['format'] },
  },
  {
    name: 'get_org_chart',
    description: 'Read the HSE Organization Chart: areas and people (name, job, area, who they report to).',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'set_theme',
    description: 'Change the dashboard colour theme.',
    input_schema: { type: 'object', properties: { theme: { type: 'string', enum: ['corporate', 'command', 'greyorange', 'lavender', 'dashgreen'] } }, required: ['theme'] },
  },
];

let client = null;
function getClient() {
  if (!client) client = new Anthropic();
  return client;
}

function aiConfigured() {
  return !!(process.env.ANTHROPIC_API_KEY && String(process.env.ANTHROPIC_API_KEY).trim());
}
function isOpen() {
  return String(process.env.AGENT_OPEN || '').trim().toLowerCase() === 'true';
}

function validMessages(messages) {
  if (!Array.isArray(messages) || !messages.length || messages.length > MAX_MESSAGES) return false;
  if (messages[0].role !== 'user') return false;
  return messages.every((m) => m && (m.role === 'user' || m.role === 'assistant') && (typeof m.content === 'string' || Array.isArray(m.content)));
}

export default async function handler(req, res) {
  if (!applyCors(req, res, 'GET, POST')) return;
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'GET') {
    return res.status(200).json({ ok: true, ai: aiConfigured(), open: isOpen() });
  }
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }
  if (!aiConfigured()) {
    return res.status(503).json({ ok: false, code: 'not_configured', error: 'The assistant is not switched on yet: add ANTHROPIC_API_KEY in the hosting settings.' });
  }
  if (!isOpen() && !verifyToken(readToken(req))) {
    return res.status(401).json({ ok: false, code: 'sign_in', error: 'Sign in as admin to use the full assistant.' });
  }

  let body = req.body;
  if (typeof body === 'string') {
    if (body.length > MAX_BODY_CHARS) return res.status(413).json({ ok: false, error: 'The conversation is too long. Start a new one.' });
    try { body = JSON.parse(body); } catch (_e) { body = null; }
  }
  const messages = body && body.messages;
  if (!validMessages(messages) || JSON.stringify(messages).length > MAX_BODY_CHARS) {
    return res.status(400).json({ ok: false, code: 'bad_request', error: 'The conversation could not be read. Start a new one.' });
  }

  try {
    const msg = await getClient().beta.messages.create({
      model: MODEL,
      max_tokens: 8000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'medium' },
      system: [{ type: 'text', text: SYSTEM, cache_control: { type: 'ephemeral' } }],
      tools: TOOLS,
      messages,
    });
    return res.status(200).json({
      ok: true,
      content: msg.content,
      stop_reason: msg.stop_reason,
      stop_details: msg.stop_details || null,
    });
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) {
      return res.status(503).json({ ok: false, code: 'key', error: 'The assistant key on the server was refused. Check ANTHROPIC_API_KEY in the hosting settings.' });
    }
    if (e instanceof Anthropic.RateLimitError) {
      return res.status(429).json({ ok: false, code: 'busy', error: 'The assistant is busy. Try again in a minute.' });
    }
    if (e instanceof Anthropic.BadRequestError) {
      return res.status(400).json({ ok: false, code: 'bad_request', error: 'The assistant could not continue this conversation. Start a new one.' });
    }
    if (e instanceof Anthropic.APIError) {
      return res.status(502).json({ ok: false, code: 'upstream', error: 'The assistant service had a problem. Try again shortly.' });
    }
    console.error('agent error', e);
    return res.status(500).json({ ok: false, error: 'The assistant hit an unexpected error.' });
  }
}
