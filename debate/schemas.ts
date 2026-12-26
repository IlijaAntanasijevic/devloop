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
const questions = {
  type: 'array',
  items: obj({ question: str, options: { type: 'array', items: obj({ label: str, description: str }) } }),
};

export const questionsSchema = obj({ questions });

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
