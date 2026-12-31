import { describe, expect, it } from 'vitest';
import { USAGE, parseCli } from '../debate/args.ts';

describe('debate command line', () => {
  it('plan alone keeps the configured effort', () => {
    expect(parseCli(['docs/plans/a.md'])).toEqual({ help: false, plan: 'docs/plans/a.md', effort: undefined });
  });

  it('--effort before or after the plan', () => {
    expect(parseCli(['--effort', 'high', 'p.md'])).toEqual({ help: false, plan: 'p.md', effort: 'high' });
    expect(parseCli(['p.md', '--effort=max'])).toEqual({ help: false, plan: 'p.md', effort: 'max' });
  });

  it('--profile takes a name; the config decides whether it exists', () => {
    expect(parseCli(['--profile', 'balanced', 'p.md'])).toEqual({ help: false, plan: 'p.md', profile: 'balanced' });
    expect(USAGE).toContain('--profile');
  });

  it('--security-effort alone or with --effort', () => {
    expect(parseCli(['--effort', 'medium', '--security-effort', 'xhigh', 'p.md'])).toEqual({ help: false, plan: 'p.md', effort: 'medium', securityEffort: 'xhigh' });
    expect(parseCli(['p.md', '--security-effort=max'])).toEqual({ help: false, plan: 'p.md', securityEffort: 'max' });
    expect(USAGE).toContain('--security-effort');
  });

  it('--plain is accepted; the command itself picks the terminal', () => {
    expect(parseCli(['--plain', 'p.md'])).toEqual({ help: false, plan: 'p.md' });
    expect(USAGE).toContain('--plain');
  });

  it('--help and -h need no plan', () => {
    expect(parseCli(['--help'])).toEqual({ help: true });
    expect(parseCli(['-h'])).toEqual({ help: true });
    expect(USAGE).toContain('--effort');
  });

  it('rejects an unknown level, an unknown option and a missing or extra plan', () => {
    expect(() => parseCli(['--effort', 'huge', 'p.md'])).toThrow('huge');
    expect(() => parseCli(['--security-effort', 'tiny', 'p.md'])).toThrow('tiny');
    for (const argv of [['p.md', '--security-effort'], ['--model', 'x', 'p.md'], ['p.md', '--effort']]) expect(() => parseCli(argv)).toThrow('Unknown option');
    expect(() => parseCli([])).toThrow('one path');
    expect(() => parseCli(['a.md', 'b.md'])).toThrow('one path');
  });
});
