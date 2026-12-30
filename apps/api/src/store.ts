import { empty, type Circle } from '@fimb/engine';

export interface SessionKey {
  player: string;
  invite: string;
  digest: string;
}
export interface Store {
  // Work must see the latest committed state. An exception rolls back both records.
  enter(key: SessionKey, create: boolean, work: (circle: Circle) => void): Promise<boolean>;
  get(
    digest: string,
    edit?: (circle: Circle, player: string) => void,
  ): Promise<{ circle: Circle; player: string; invite: string } | undefined>;
}

export class Memory implements Store {
  private circles = new Map<string, Circle>();
  private sessions = new Map<string, SessionKey>();
  async enter(key: SessionKey, create: boolean, work: (circle: Circle) => void) {
    const next = create ? empty() : structuredClone(this.circles.get(key.invite));
    if (!next) return false;
    work(next);
    this.circles.set(key.invite, next);
    this.sessions.set(key.digest, key);
    return true;
  }
  async get(digest: string, edit?: (circle: Circle, player: string) => void) {
    const session = this.sessions.get(digest);
    if (!session) return;
    const { invite, player } = session;
    const circle = structuredClone(this.circles.get(invite));
    if (!circle) return;
    if (edit) {
      edit(circle, player);
      this.circles.set(invite, circle);
    }
    return { circle, invite, player };
  }
}
