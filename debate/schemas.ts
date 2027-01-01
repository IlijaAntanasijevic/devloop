const str = { type: 'string' };
const obj = (properties: Record<string, object>) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});

const finding = obj({
  id: str,
  blocking: { type: 'boolean' },
  rules: { type: 'array', items: str },
  file: str,
  line: { type: 'integer' },
  description: str,
  suggestion: str,
});

// An agent never chooses alone: 2-4 options, its recommendation first; the owner may also answer in their own words.
// The rules for the marks are here, because every agent that asks gets the schema.
const questions = {
  type: 'array',
  items: obj({
    question: str,
    options: { type: 'array', items: obj({ label: str, description: str }) },
    blocks: { type: 'boolean', description: 'true only when your work cannot go on correctly without the answer: everything else depends on it, or a wrong guess is expensive to undo. false when the work can go on by your recommendation, or with that part left out.' },
    why: { type: 'string', description: 'One short sentence for the owner: why it blocks, or why it can wait.' },
    sensitive: { type: 'string', enum: ['no', 'access', 'personal data', 'payments', 'deleting data'], description: 'The area the answer decides about; "no" when it decides about none of them. Set it also when you are not sure.' },
    strictest: { type: 'string', description: 'When sensitive is not "no": the strictest variant that is safe until the owner answers, for example "nobody has access". Otherwise empty.' },
  }),
};

export const questionsSchema = obj({ questions });

export const askBackSchema = obj({ answer: str });

// `old` is an exact piece of the file that `new` replaces; empty `old` adds `new` at the end.
const rules = { type: 'array', items: obj({ file: str, old: str, new: str }) };
export const sharedSchema = obj({ rules, records: { type: 'array', items: obj({ title: str, text: str }) }, questions });
export const draftSchema = obj({ branch: str, plan: str, open: { type: 'array', items: str }, questions });
export const planSchema = obj({ plan: str, questions });
export const compareSchema = obj({ fits: { type: 'boolean' }, plan: str, questions });
export const lateSchema = obj({ same: { type: 'boolean' }, plan: str, rules, code: { type: 'array', items: str }, branch: str, content: str, questions });

// The documents of a project from zero. `files` are whole new texts, `changes` exact edits of accepted documents.
const documents = {
  files: { type: 'array', items: obj({ path: str, text: str }) },
  changes: rules,
  records: { type: 'array', items: obj({ title: str, text: str }) },
  needs: { type: 'array', items: obj({ id: str, branches: { type: 'array', items: str } }), description: 'For every open question of the documents, the branches of the roadmap that rest on its answer. Empty before there is a roadmap.' },
};
export const understoodSchema = obj({ text: str, questions });
export const documentsSchema = obj({ ...documents, questions });
export const designSchema = obj({ ...documents, page: obj({ lang: str, title: str, css: str, body: str, script: str }), questions });
export const changeSchema = obj({ ...documents, branch: str, content: str, questions });
export const termsSchema = obj({ terms: { type: 'array', items: str }, questions });
export const factsSchema = obj({ facts: { type: 'array', items: obj({ term: str, text: str, sources: { type: 'array', items: str } }) } });

export const reviewSchema = obj({ findings: { type: 'array', items: finding }, summary: str, questions });

export const implementerSchema = obj({
  summary: str,
  responses: {
    type: 'array',
    items: obj({ id: str, status: { type: 'string', enum: ['fixed', 'rejected'] }, note: str }),
  },
  questions,
});

export const commitSchema = obj({ message: str, questions });

export const judgeSchema = obj({
  decisions: {
    type: 'array',
    items: obj({
      id: str,
      verdict: { type: 'string', enum: ['upheld', 'dismissed'] },
      blocking: { type: 'boolean' },
      duplicateOf: str,
      reason: str,
    }),
  },
  summary: str,
  questions,
});
