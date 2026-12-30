// One brief with competing versions. The host supplies the source, copy and
// review checks, and revalidates the chosen version before any handoff.
export class Drafts {
  brief = '';
  versions = [];
  decisions = [];
  pending;

  constructor(key) {
    this.key = key;
  }

  add(source, copy) {
    this.versions.push({ source, copy });
  }

  revise(version, copy, reason, generated = false) {
    if (!reason.trim()) throw new Error('Explain the change');
    const parent = this.versions.indexOf(version) + 1;
    if (!parent) throw new Error('Unknown parent');
    this.versions.push({ source: version.source, copy, parent, reason, generated });
    this.invalidate();
  }

  record(version, action, reason, reviewed) {
    const number = this.versions.indexOf(version) + 1;
    if (!number || !reason.trim()) throw new Error('Choose a version and explain the decision');
    if (!['pass', 'revise', 'shortlist'].includes(action)) throw new Error('Unknown decision');
    if (action === 'shortlist' && !reviewed) throw new Error('Review this version first');
    const decision = { number, action, reason, brief: this.brief };
    this.decisions.unshift(decision);
    this.pending = action === 'shortlist' ? decision : undefined;
  }

  ready(version, reason) {
    return (
      !!this.pending &&
      this.versions[this.pending.number - 1] === version &&
      this.pending.brief === this.brief &&
      this.pending.reason === reason
    );
  }

  invalidate() {
    this.pending = undefined;
  }
}
