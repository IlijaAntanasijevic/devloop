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
// Steps 8 to 10 of a project from zero.
const strs = { type: 'array', items: str };
export const setupSchema = obj({
  mainBranch: str,
  check: { type: 'string', description: 'The quick command for while the work goes on, or empty.' },
  commitTypes: strs,
  branch: { type: 'string', description: 'A regex for the names of branches, or empty for any name.' },
  script: { type: 'string', description: 'The whole text of tools/verify.sh, only when the task asks for it; otherwise empty.' },
  reasons: { type: 'string', description: 'For the owner: one short line per value, why it is that one.' },
  questions,
});
const skill = { name: str, pattern: { type: 'string', description: 'A regex for the paths, relative to the project, whose work needs the skill.' }, always: { type: 'array', items: { type: 'string', enum: ['implementer', 'critic', 'reviewer-security', 'reviewer-arch', 'judge'] }, description: 'The agents that need it in every call, whatever the paths. Usually empty: the implementer and the critic get it by the paths.' } };
export const skillListSchema = obj({ skills: { type: 'array', items: obj({ ...skill, covers: str }) }, questions });
export const skillTextsSchema = obj({ skills: { type: 'array', items: obj({ ...skill, text: str }) }, questions });
export const skillTestsSchema = obj({ cases: { type: 'array', items: obj({ skill: str, name: str, expected: str, prompt: str, graders: { type: 'array', items: obj({ name: str, text: str }) } }) }, questions });
// A change of the idea: first what it touches, then the exact edits.
export const affectedSchema = obj({ text: str, built: { type: 'array', items: str, description: 'The branches of the roadmap whose finished code the change touches.' }, questions });
export const ideaSchema = obj({ ...documents, closes: { type: 'array', items: str, description: 'The IDs of open questions this change answers or makes pointless.' }, code: strs, sensitive: { type: 'boolean', description: 'Whether `code` touches access, personal data, payments or deleting data.' }, questions });
// Only the first one can wait; the others are the minimum of every first version.
export const MAY_WAIT = 'none of these';
const area = { type: 'string', enum: [MAY_WAIT, 'sign-in and permissions', "separating one user's data from another's", 'secrets', 'build and tests', 'review by another agent'], description: 'Which of these it touches, also in part.' };
const later = { type: 'array', description: 'What a first version can do without.', items: obj({ what: str, why: { type: 'string', description: 'One short sentence: why it can wait.' }, back: { type: 'string', description: 'What should bring it back, for example "before the first paying customer".' }, area, inEnglish: { type: 'string', description: 'The same `what` in English, for a check by the script.' } }) };
type Schema = ReturnType<typeof obj>;
export const withLater = (s: Schema) => obj({ ...s.properties, later });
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

export const notesSchema = obj({
  notes: {
    type: 'array',
    items: obj({
      answer: { type: 'integer', description: 'The number of the answer it comes from.' },
      rule: str,
      reason: { type: 'string', description: 'Why, in one short sentence, or empty when the answer does not say it.' },
      place: { type: 'string', enum: ['project', 'habits'] },
      replaces: { type: 'string', description: 'The ID of the existing note this answer changes, or empty.' },
    }),
  },
  cleanup: { type: 'array', items: obj({ ids: strs, rule: str, reason: str, why: str }) },
});
