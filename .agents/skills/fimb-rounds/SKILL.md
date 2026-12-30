---
name: fimb-rounds
description: Change the asynchronous Fill in my Blank rules, seat lifecycle, guest membership or API projections and test privacy and concurrency.
---
Trace one guest through a circle in packages/engine and tests/game.test.ts. Describe the affected transition, its actor and the outcome of a retry. Treat each new seat ID as a new round. Preserve the audience and the four-card hands chosen at posting. Test a late joiner.

Apply mutations once inside Store.get with its edit callback. Keep external I/O out of the lock. Persist notifications through a transactional outbox if adding delivery. A second verdict must never mint another star. Handle stale moves with a conflict and a way to refresh.

Assert the player-specific JSON, including what is absent. Before the verdict expose neither another hand nor any mapping from answers to players, including timing and order clues. Keep the judge free to play elsewhere. For timers, inject time, simulate an absent judge and prove unrelated games still advance. Run the shared contract against memory, Node/Postgres and workerd/Postgres.
