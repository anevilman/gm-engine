# Open questions for Bradley

Only open questions live here. When one is answered, fold the answer into the relevant design file and delete it here.

1. **Product name / brand.** It needs its own name (no "Pathfinder"). Do you want a "compatible with" line at all, given it means checking Paizo's current compatibility terms? The code license for the engine (MIT/Apache vs closed) is part of this; until then all rights are reserved for the code (see LICENSE).
2. **Player authority vs fairness in multiplayer.** Phase 1 gives every player full override and lets any player answer GM decision pauses. With several players, should overrides and GM rulings need the table owner or a vote, or is "anyone can, everything is logged" enough?
3. **Theater-of-mind combat.** Phase 1 requires a gridded map for combat. With decision pauses, gridless combat could resolve targeting, reach and areas by asking. Do you want that eventually, or is "a fight always spawns a battlemap child node" fine?
4. **Jev access, director model and voice runtime** (Phase 2). Do you have a TypeSafe Direct key? Which premium model? Local GPU for NPC voices, or a cheap hosted model? Acceptable latency per PC action?
