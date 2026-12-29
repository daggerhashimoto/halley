import Elastic.Breaker
import Elastic.Valuation
/-!
# The valuation status and the admin

`Elastic.Model` leaves out what the contract stores beside the books: when each accepted price was
observed, the reading that waits for confirmation, the `valuation_status` and the oracle settings.
The first half of this file adds them, with the admin's `confirm_pending_snapshot` and
`update_asset_oracle`, and is to be compared with `contracts/elastic-vault/src/oracle.rs`. The
second half proves what `Live` means and what the admin can and cannot do.

A feed's reading is its price in USD with 7 decimals and the time it was observed. How the contract
gets one from the feed (decimals, medians) is left out here too.
-/
namespace Elastic

/-! ## State -/

/-- `ValuationStatus`. -/
inductive Status where
  /-- Every price came from a fresh reading. -/
  | live
  /-- `Partial`: at least one stale feed carried its last accepted price forward. -/
  | carried
  /-- `CircuitBreakerTripped`. -/
  | tripped
deriving DecidableEq

/-- The oracle settings of every asset (`AssetConfig`). -/
structure Feeds extends Limits where
  /-- `max_staleness_secs`. -/
  maxStale : Nat → Nat

/-- The oracle settings of one asset. -/
structure Feed where
  maxDeviation : Nat
  minPrice : Nat
  maxPrice : Nat
  maxStale : Nat

/-- `PendingSnapshot`: a reading that tripped the breaker. -/
structure Waiting extends Pending where
  /-- `new_nav`: its NAV, or `i128::MAX` if that did not fit. -/
  nav : Nat
  /-- Some feed was stale and carried its accepted price forward. -/
  carried : Bool

/-- Everything `ElasticVault` stores, and weUSD. -/
structure Vault where
  /-- The accepted prices and the NAV are in here. -/
  books : State
  /-- `AcceptedSnapshot.obs_ts`. -/
  time : Nat → Nat
  pending : Option Waiting
  status : Status
  feeds : Feeds

def Vault.accepted (v : Vault) : Snapshot := ⟨v.books.price, v.time⟩

/-- The part of the state that `sync` in `Elastic.Model` works on. -/
def Vault.valuation (v : Vault) : Valuation :=
  ⟨v.accepted, v.books.nav, v.pending.map Waiting.toPending⟩

/-! ## Calls -/

/-- `PENDING_EXPIRY_SECS`. -/
def pendingExpiry : Nat := 3600

/-- `usable_reading`: positive, not from the future, and not stale. -/
def usable (f : Feeds) (now : Nat) (sample : Nat → Option (Nat × Nat)) (i : Nat) :
    Option (Nat × Nat) :=
  (sample i).filter fun r => 0 < r.1 ∧ r.2 ≤ now ∧ now ≤ r.2 + f.maxStale i

/-- `oracle::commit`. -/
def Vault.commit (c : Config) (v : Vault) (new : Snapshot) (carried : Bool) : Vault :=
  { v with
    books := State.revalue c { v.books with price := new.price }
    time := new.time
    pending := none
    status := if carried then .carried else .live }

/-- `oracle::trip`. -/
def Vault.trip (c : Config) (v : Vault) (new : Snapshot) (carried : Bool) (now : Nat) : Vault :=
  let nav := navOf c v.books.pool new.price
  { v with
    pending := some
      { snapshot := new, trippedAt := now, carried := carried
        nav := if nav < i128Limit then nav else i128Limit - 1 }
    status := .tripped }

/-- `sync_rebase`. -/
def Vault.sync (c : Config) (v : Vault) (now : Nat) (sample : Nat → Option (Nat × Nat)) : Vault :=
  let l := v.feeds.toLimits
  let reading := usable v.feeds now sample
  let new := candidate v.accepted reading
  let carried := decide (∃ i, i < c.assets ∧ fresh v.accepted reading i = none)
  if InBounds c l v.accepted reading ∧ navOf c v.books.pool new.price < i128Limit then
    if Calm c l v.books.pool v.accepted new then v.commit c new carried
    else match v.pending with
      | none => v.trip c new carried now
      | some p =>
        if ∀ i, i < c.assets → ¬ Deviates (p.snapshot.price i) (new.price i) confirmTolerance then
          if Confirmed c l now v.accepted p.toPending new then v.commit c new carried else v
        else v.trip c new carried now
  else v.trip c new carried now

/-- `confirm_pending_snapshot`, called by the admin. -/
def Vault.confirm (c : Config) (v : Vault) (now expected : Nat) : Option Vault :=
  match v.pending with
  | none => none
  | some p =>
    if p.nav = expected ∧ p.nav ≠ i128Limit - 1 ∧ now ≤ p.trippedAt + pendingExpiry ∧
        (∀ i, i < c.assets → v.feeds.minPrice i ≤ p.snapshot.price i ∧
          p.snapshot.price i ≤ v.feeds.maxPrice i) ∧
        navOf c v.books.pool p.snapshot.price < i128Limit then
      some (v.commit c p.snapshot p.carried)
    else none

def Feeds.set (f : Feeds) (i : Nat) (new : Feed) : Feeds where
  maxDeviation := upd f.maxDeviation i new.maxDeviation
  minPrice := upd f.minPrice i new.minPrice
  maxPrice := upd f.maxPrice i new.maxPrice
  maxStale := upd f.maxStale i new.maxStale

/-- `update_asset_oracle`, called by the admin. The token and its decimals cannot change. Which feed
is read shows only in the samples of later syncs. -/
def Vault.updateOracle (c : Config) (v : Vault) (i : Nat) (new : Feed) : Option Vault :=
  if i < c.assets ∧ 0 < new.maxStale ∧ 0 < new.maxDeviation ∧ 0 < new.minPrice ∧
      new.minPrice ≤ new.maxPrice then
    some { v with feeds := v.feeds.set i new, pending := none }
  else none

/-- Every call that does not touch prices, as in `Elastic.Model`. A mint fails if NAV no longer
fits in an `i128`; a redemption then freezes the valuation (`oracle::freeze`). -/
def Vault.trade (c : Config) (v : Vault) (op : Op) : Option Vault :=
  (step c v.books op).bind fun b =>
    match op with
    | .reprice _ => none
    | .mint _ _ => if navOf c b.pool b.price < i128Limit then some { v with books := b } else none
    | .redeem _ _ _ _ => some { v with
        books := b
        status := if navOf c b.pool b.price < i128Limit then v.status else .tripped }
    | _ => some { v with books := b }

inductive Act where
  | trade (op : Op)
  /-- Anyone calls `sync_rebase` at time `now`, when the feeds hold `sample`. -/
  | sync (now : Nat) (sample : Nat → Option (Nat × Nat))
  | confirm (now expected : Nat)
  | updateOracle (asset : Nat) (feed : Feed)

/-- One successful call. -/
def Vault.act (c : Config) (v : Vault) : Act → Option Vault
  | .trade op => v.trade c op
  | .sync now sample => some (v.sync c now sample)
  | .confirm now expected => v.confirm c now expected
  | .updateOracle i new => v.updateOracle c i new

def Vault.play (c : Config) (v : Vault) : List Act → Option Vault
  | [] => some v
  | a :: as => (v.act c a).bind fun v' => v'.play c as

/-- What `initialize` leaves behind. `initial_snapshot` takes only fresh prices within bounds. -/
structure Vault.Initial (c : Config) (v : Vault) : Prop where
  books : Elastic.Initial c v.books
  nav_fits : v.books.nav < i128Limit
  bounds : ∀ i, i < c.assets →
    v.feeds.minPrice i ≤ v.books.price i ∧ v.books.price i ≤ v.feeds.maxPrice i
  pending : v.pending = none
  status : v.status = .live

/-! ## The model of the breaker is the same one -/

variable {c : Config}

/-- What a sync can do: accept the reading, make it wait, or leave everything as it is. -/
theorem Vault.sync_cases (c : Config) (v : Vault) (now : Nat) (sample : Nat → Option (Nat × Nat)) :
    let reading := usable v.feeds now sample
    let new := candidate v.accepted reading
    let carried := decide (∃ i, i < c.assets ∧ fresh v.accepted reading i = none)
    (v.sync c now sample = v.commit c new carried ∧ InBounds c v.feeds.toLimits v.accepted reading ∧
        navOf c v.books.pool new.price < i128Limit) ∨
      v.sync c now sample = v.trip c new carried now ∨
      (v.sync c now sample = v ∧ v.pending ≠ none) := by
  intro reading new carried
  simp only [Vault.sync]
  split
  · rename_i hb
    split
    · exact .inl ⟨rfl, hb⟩
    split
    · exact .inr (.inl rfl)
    rename_i p hp
    split
    · split
      · exact .inl ⟨rfl, hb⟩
      · exact .inr (.inr ⟨rfl, by rw [hp]; exact nofun⟩)
    · exact .inr (.inl rfl)
  · exact .inr (.inl rfl)

/-- `sync` here does to prices, NAV and the waiting reading what `sync` in `Elastic.Model` does, so
the theorems in `Elastic.Breaker` and the recordings speak of it too. -/
theorem Vault.sync_is_sync (v : Vault) (now : Nat) (sample : Nat → Option (Nat × Nat)) :
    (v.sync c now sample).valuation
      = (Elastic.sync c v.feeds.toLimits v.books.pool now v.valuation
          (usable v.feeds now sample)).2 := by
  simp only [Vault.sync, Elastic.sync, show v.valuation.accepted = v.accepted from rfl]
  by_cases hb : InBounds c v.feeds.toLimits v.accepted (usable v.feeds now sample) ∧
      navOf c v.books.pool (candidate v.accepted (usable v.feeds now sample)).price < i128Limit
  · rw [ite_eq_left hb, ite_eq_left hb]
    by_cases hcalm : Calm c v.feeds.toLimits v.books.pool v.accepted
        (candidate v.accepted (usable v.feeds now sample))
    · rw [ite_eq_left hcalm, ite_eq_left hcalm]; rfl
    rw [ite_eq_right hcalm, ite_eq_right hcalm]
    cases hp : v.pending with
    | none => simp only [Vault.valuation, hp, Option.map]; rfl
    | some p =>
      simp only [Vault.valuation, hp, Option.map]
      split
      · split
        · rfl
        · simp only [hp]
      · rfl
  · rw [ite_eq_right hb, ite_eq_right hb]; rfl

/-! ## The books -/

/-- What the contract keeps true about its own record of the valuation. -/
structure Vault.Sound (v : Vault) : Prop where
  /-- A reading waits only while the breaker is tripped. -/
  pending_tripped : v.pending ≠ none → v.status = .tripped
  /-- A waiting reading is no older than the accepted one. -/
  pending_time : ∀ p, v.pending = some p → ∀ i, v.time i ≤ p.snapshot.time i
  nav_fits : v.books.nav < i128Limit

theorem Vault.Initial.sound {v : Vault} (h : v.Initial c) : v.Sound :=
  ⟨fun hp => absurd h.pending hp, by simp [h.pending], h.nav_fits⟩

theorem candidate_time (a : Snapshot) (reading : Nat → Option (Nat × Nat)) (i : Nat) :
    a.time i ≤ (candidate a reading).time i := by
  simp only [candidate]
  cases hf : fresh a reading i with
  | none => exact Nat.le_refl _
  | some r => simpa using (Option.filter_eq_some_iff.1 hf).2

/-- What a trade can do: only a redemption can touch the status, and only to trip the breaker. -/
theorem Vault.trade_spec {v v' : Vault} {op : Op} (h : v.trade c op = some v') :
    step c v.books op = some v'.books ∧ (∀ p, op ≠ .reprice p) ∧ v'.time = v.time ∧
      v'.pending = v.pending ∧ v'.feeds = v.feeds ∧ v'.books.price = v.books.price ∧
      (v'.status = v.status ∨ v'.status = .tripped) ∧
      (v.books.nav < i128Limit → v'.books.nav < i128Limit) := by
  simp only [Vault.trade, Option.bind_eq_some_iff] at h
  obtain ⟨b, hb, h⟩ := h
  have hb' := hb
  cases op with
  | reprice => cases h
  | mint =>
    simp only [Option.ite_none_right_eq_some, Option.some.injEq] at h
    obtain ⟨hfit, rfl⟩ := h
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hb
    obtain ⟨_, rfl⟩ := hb
    exact ⟨hb', nofun, rfl, rfl, rfl, rfl, .inl rfl, fun _ => hfit⟩
  | redeem =>
    simp only [Option.some.injEq] at h
    subst h
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hb
    obtain ⟨_, rfl⟩ := hb
    refine ⟨hb', nofun, rfl, rfl, rfl, rfl, ?_, fun hnav => ?_⟩
    · dsimp only; split
      · exact .inl rfl
      · exact .inr rfl
    · simp only [State.revalueOr]
      split
      · assumption
      · omega
  | transfer | wrap | unwrap | weusdTransfer | claim | donate | clawback =>
    simp only [Option.some.injEq] at h
    subst h
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hb
    obtain ⟨_, rfl⟩ := hb
    exact ⟨hb', nofun, rfl, rfl, rfl, rfl, .inl rfl, id⟩

theorem Vault.confirm_spec {v v' : Vault} {now expected : Nat}
    (h : v.confirm c now expected = some v') :
    ∃ p, v.pending = some p ∧ p.nav = expected ∧ now ≤ p.trippedAt + pendingExpiry ∧
      (∀ i, i < c.assets → v.feeds.minPrice i ≤ p.snapshot.price i ∧
        p.snapshot.price i ≤ v.feeds.maxPrice i) ∧
      navOf c v.books.pool p.snapshot.price < i128Limit ∧
      v' = v.commit c p.snapshot p.carried := by
  simp only [Vault.confirm] at h
  split at h
  · cases h
  rename_i p hp
  simp only [Option.ite_none_right_eq_some, Option.some.injEq] at h
  obtain ⟨⟨h1, _, h2, h3, h4⟩, rfl⟩ := h
  exact ⟨p, hp, h1, h2, h3, h4, rfl⟩

theorem Vault.act_sound {v v' : Vault} {a : Act} (h : v.Sound) (ha : v.act c a = some v') :
    v'.Sound := by
  cases a with
  | trade op =>
    obtain ⟨_, _, ht, hp, _, _, hst, hnav⟩ := Vault.trade_spec ha
    refine ⟨fun hne => ?_, fun p hpp i => ?_, hnav h.nav_fits⟩
    · rcases hst with e | e
      · rw [e]; exact h.pending_tripped (hp ▸ hne)
      · exact e
    · rw [ht]; exact h.pending_time p (hp ▸ hpp) i
  | sync now sample =>
    simp only [Vault.act, Option.some.injEq] at ha
    subst ha
    rcases Vault.sync_cases c v now sample with ⟨e, _, hfit⟩ | e | ⟨e, _⟩ <;> rw [e]
    · exact ⟨fun hne => absurd rfl hne, nofun, hfit⟩
    · refine ⟨fun _ => rfl, fun p hp i => ?_, h.nav_fits⟩
      simp only [Vault.trip, Option.some.injEq] at hp
      subst hp
      exact candidate_time v.accepted _ i
    · exact h
  | confirm now expected =>
    obtain ⟨p, _, _, _, _, hfit, rfl⟩ := Vault.confirm_spec ha
    exact ⟨fun hne => absurd rfl hne, nofun, hfit⟩
  | updateOracle i new =>
    simp only [Vault.act, Vault.updateOracle, Option.ite_none_right_eq_some,
      Option.some.injEq] at ha
    obtain ⟨_, rfl⟩ := ha
    exact ⟨fun hne => absurd rfl hne, nofun, h.nav_fits⟩

/-- Lifts a one-call fact to whole histories. `P` may speak of the calls made so far. -/
theorem Vault.play_induct {P : List Act → Vault → Prop}
    (hstep : ∀ done a v v', P done v → v.act c a = some v' → P (done ++ [a]) v') :
    ∀ (as done : List Act) (v v' : Vault), P done v → v.play c as = some v' → P (done ++ as) v'
  | [], done, v, v', hp, hr => by
    simp only [Vault.play, Option.some.injEq] at hr; subst hr; simpa using hp
  | a :: as, done, v, v', hp, hr => by
    simp only [Vault.play, Option.bind_eq_some_iff] at hr
    obtain ⟨m, hm, hr⟩ := hr
    simpa using Vault.play_induct hstep as (done ++ [a]) m v' (hstep done a v m hp hm) hr

theorem Vault.play_sound {v v' : Vault} {as : List Act} (h : v.Sound)
    (hr : v.play c as = some v') : v'.Sound :=
  Vault.play_induct (P := fun _ v => v.Sound) (fun _ _ _ _ h ha => Vault.act_sound h ha)
    as [] v v' h hr

theorem run_append {s m s' : State} : ∀ {ops ops' : List Op}, run c s ops = some m →
    run c m ops' = some s' → run c s (ops ++ ops') = some s'
  | [], _, h, h' => by simp only [run, Option.some.injEq] at h; subst h; exact h'
  | op :: ops, _, h, h' => by
    simp only [run, Option.bind_eq_some_iff] at h
    obtain ⟨x, hx, h⟩ := h
    simp only [List.cons_append, run, hx, Option.bind_some]
    exact run_append h h'

theorem Vault.act_is_run {v v' : Vault} {a : Act} (ha : v.act c a = some v') :
    ∃ ops, run c v.books ops = some v'.books ∧
      ∀ op, op ∈ ops → a = .trade op ∨ ∃ p, op = .reprice p := by
  have commit : ∀ new carried, ∃ ops, run c v.books ops = some (v.commit c new carried).books ∧
      ∀ op, op ∈ ops → a = .trade op ∨ ∃ p, op = .reprice p := fun new carried =>
    ⟨[.reprice new.price], rfl, fun op h => .inr ⟨_, by simpa using h⟩⟩
  have stay : v'.books = v.books → ∃ ops, run c v.books ops = some v'.books ∧
      ∀ op, op ∈ ops → a = .trade op ∨ ∃ p, op = .reprice p := fun e =>
    ⟨[], by rw [e]; rfl, nofun⟩
  cases a with
  | trade op =>
    exact ⟨[op], by simp only [run, (Vault.trade_spec ha).1, Option.bind_some],
      fun o h => .inl (by simp at h; rw [h])⟩
  | sync now sample =>
    simp only [Vault.act, Option.some.injEq] at ha
    subst ha
    rcases Vault.sync_cases c v now sample with ⟨e, _⟩ | e | ⟨e, _⟩
    · rw [e]; exact commit _ _
    · exact stay (by rw [e]; rfl)
    · exact stay (by rw [e])
  | confirm now expected =>
    obtain ⟨p, _, _, _, _, _, rfl⟩ := Vault.confirm_spec ha
    exact commit _ _
  | updateOracle i new =>
    simp only [Vault.act, Vault.updateOracle, Option.ite_none_right_eq_some,
      Option.some.injEq] at ha
    obtain ⟨_, rfl⟩ := ha
    exact stay rfl

/-- **Every theorem about eUSD's books still holds** with the status, the waiting reading and the
admin in the picture. Any history is, for the books, a run of the model those theorems are about:
the same trades in the same order, with a change of prices where a sync or the admin made one. -/
theorem Vault.play_is_run {v v' : Vault} {as : List Act} (hr : v.play c as = some v') :
    ∃ ops, run c v.books ops = some v'.books ∧
      ∀ op, op ∈ ops → .trade op ∈ as ∨ ∃ p, op = .reprice p := by
  have := Vault.play_induct (c := c)
    (P := fun done w => ∃ ops, run c v.books ops = some w.books ∧
      ∀ op, op ∈ ops → .trade op ∈ done ∨ ∃ p, op = .reprice p)
    (fun done a w w' ⟨ops, hrun, hops⟩ ha => by
      obtain ⟨ops', hrun', hops'⟩ := Vault.act_is_run ha
      refine ⟨ops ++ ops', run_append hrun hrun', fun op hop => ?_⟩
      rcases List.mem_append.1 hop with h | h
      · exact (hops op h).imp (List.mem_append_left _) id
      · exact (hops' op h).imp (fun e => by simp [e]) id)
    as [] v v' ⟨[], rfl, nofun⟩ hr
  simpa using this

/-! ## Where prices come from -/

/-- A reading that a fresh candidate price came from. -/
theorem candidate_source {f : Feeds} {a : Snapshot} {now : Nat} {sample : Nat → Option (Nat × Nat)}
    (i : Nat) :
    let new := candidate a (usable f now sample)
    (fresh a (usable f now sample) i = none ∧ new.price i = a.price i ∧ new.time i = a.time i) ∨
      (sample i = some (new.price i, new.time i) ∧ 0 < new.price i ∧ new.time i ≤ now ∧
        now ≤ new.time i + f.maxStale i) := by
  intro new
  cases hf : fresh a (usable f now sample) i with
  | none => exact .inl ⟨rfl, by simp [new, candidate, hf], by simp [new, candidate, hf]⟩
  | some r =>
    refine .inr ?_
    have h1 := (Option.filter_eq_some_iff.1 hf).1
    obtain ⟨h2, h3⟩ := Option.filter_eq_some_iff.1 h1
    have ep : new.price i = r.1 := by simp [new, candidate, hf]
    have et : new.time i = r.2 := by simp [new, candidate, hf]
    rw [ep, et]
    exact ⟨h2, by simpa using h3⟩

/-- Some sync among `as` was given this price for asset `i`. -/
def ReadBySync (as : List Act) (i price time : Nat) : Prop :=
  ∃ now sample, .sync now sample ∈ as ∧ sample i = some (price, time) ∧ 0 < price ∧ time ≤ now

theorem ReadBySync.later {as : List Act} {a : Act} {i p t : Nat} (h : ReadBySync as i p t) :
    ReadBySync (as ++ [a]) i p t := by
  obtain ⟨now, sample, hm, h⟩ := h
  exact ⟨now, sample, List.mem_append_left _ hm, h⟩

/-- **Nobody can make up a price, the admin included.** Every accepted price is the one from launch
or one that the asset's feed showed to some `sync_rebase`, with its true observation time. So is
every price waiting for confirmation. -/
theorem every_price_was_read {v v' : Vault} {as : List Act} (h : v.Initial c)
    (hr : v.play c as = some v') (i : Nat) :
    let known := fun price time =>
      (price = v.books.price i ∧ time = v.time i) ∨ ReadBySync as i price time
    known (v'.books.price i) (v'.time i) ∧
      ∀ p, v'.pending = some p → known (p.snapshot.price i) (p.snapshot.time i) := by
  have := Vault.play_induct (c := c)
    (P := fun done w =>
      ((w.books.price i = v.books.price i ∧ w.time i = v.time i) ∨
        ReadBySync done i (w.books.price i) (w.time i)) ∧
      ∀ p, w.pending = some p →
        (p.snapshot.price i = v.books.price i ∧ p.snapshot.time i = v.time i) ∨
        ReadBySync done i (p.snapshot.price i) (p.snapshot.time i))
    (fun done a w w' ⟨h1, h2⟩ ha => by
      have h1' := h1.imp_right (ReadBySync.later (a := a))
      have h2' := fun p hp => (h2 p hp).imp_right (ReadBySync.later (a := a))
      cases a with
      | trade op =>
        obtain ⟨_, _, ht, hp, _, hpr, _⟩ := Vault.trade_spec ha
        rw [ht, hp, hpr]; exact ⟨h1', h2'⟩
      | sync now sample =>
        simp only [Vault.act, Option.some.injEq] at ha
        subst ha
        have hc : ∀ x : Snapshot, x = candidate w.accepted (usable w.feeds now sample) →
            (x.price i = v.books.price i ∧ x.time i = v.time i) ∨
              ReadBySync (done ++ [.sync now sample]) i (x.price i) (x.time i) := by
          rintro _ rfl
          rcases candidate_source (f := w.feeds) (a := w.accepted) (now := now)
            (sample := sample) i with ⟨_, e1, e2⟩ | ⟨h, h3, h4, _⟩
          · rw [e1, e2]; exact h1'
          · exact .inr ⟨now, sample, by simp, h, h3, h4⟩
        rcases Vault.sync_cases c w now sample with ⟨e, _⟩ | e | ⟨e, _⟩ <;> rw [e]
        · exact ⟨hc _ rfl, nofun⟩
        · refine ⟨h1', fun p hp => ?_⟩
          simp only [Vault.trip, Option.some.injEq] at hp
          subst hp
          exact hc _ rfl
        · exact ⟨h1', h2'⟩
      | confirm now expected =>
        obtain ⟨p, hp, _, _, _, _, rfl⟩ := Vault.confirm_spec ha
        exact ⟨h2' p hp, nofun⟩
      | updateOracle j new =>
        simp only [Vault.act, Vault.updateOracle, Option.ite_none_right_eq_some,
          Option.some.injEq] at ha
        obtain ⟨_, rfl⟩ := ha
        exact ⟨h1', nofun⟩)
    as [] v v' ⟨.inl ⟨rfl, rfl⟩, by simp [h.pending]⟩ hr
  simpa using this

/-- Some single sync among `as` read all these prices, each from a feed that was not stale. -/
def AllReadBySync (c : Config) (as : List Act) (s : Snapshot) : Prop :=
  ∃ now sample, .sync now sample ∈ as ∧
    ∀ i, i < c.assets → sample i = some (s.price i, s.time i) ∧ 0 < s.price i ∧ s.time i ≤ now

/-- **What `Live` means.** The accepted prices are those from launch, or one single `sync_rebase`
read every one of them from its feed, none of them stale at that moment. No other reading is
waiting. It does *not* mean that they are recent now: see `live_does_not_expire`. -/
theorem live_prices_were_all_fresh {v v' : Vault} {as : List Act} (h : v.Initial c)
    (hr : v.play c as = some v') (hlive : v'.status = .live) :
    v'.pending = none ∧ v'.books.nav < i128Limit ∧
      (v'.accepted = v.accepted ∨ AllReadBySync c as v'.accepted) := by
  have hs := Vault.play_sound h.sound hr
  refine ⟨?_, hs.nav_fits, ?_⟩
  · refine Classical.byContradiction fun hp => ?_
    have := hs.pending_tripped hp; simp [hlive] at this
  have later : ∀ {done : List Act} {a : Act} {s : Snapshot}, AllReadBySync c done s →
      AllReadBySync c (done ++ [a]) s := fun ⟨now, sample, hm, h⟩ =>
    ⟨now, sample, List.mem_append_left _ hm, h⟩
  have := Vault.play_induct (c := c)
    (P := fun done w =>
      (w.status = .live → w.accepted = v.accepted ∨ AllReadBySync c done w.accepted) ∧
      ∀ p, w.pending = some p → p.carried = false → AllReadBySync c done p.snapshot)
    (fun done a w w' ⟨h1, h2⟩ ha => by
      have h1' := fun hl => (h1 hl).imp_right (later (a := a))
      have h2' := fun p hp hc => later (a := a) (h2 p hp hc)
      cases a with
      | trade op =>
        obtain ⟨_, _, ht, hp, _, hpr, hst, _⟩ := Vault.trade_spec ha
        have e : w'.accepted = w.accepted := by simp only [Vault.accepted, ht, hpr]
        rw [hp, e]
        refine ⟨fun hl => h1' ?_, h2'⟩
        rcases hst with e | e
        · rw [← e, hl]
        · rw [e] at hl; cases hl
      | sync now sample =>
        simp only [Vault.act, Option.some.injEq] at ha
        subst ha
        have hc : ¬ (∃ i, i < c.assets ∧
              fresh w.accepted (usable w.feeds now sample) i = none) →
            AllReadBySync c (done ++ [.sync now sample])
              (candidate w.accepted (usable w.feeds now sample)) := fun hf => by
          refine ⟨now, sample, by simp, fun i hi => ?_⟩
          rcases candidate_source (f := w.feeds) (a := w.accepted) (now := now)
            (sample := sample) i with ⟨e, _⟩ | ⟨h, h3, h4, _⟩
          · exact absurd ⟨i, hi, e⟩ hf
          · exact ⟨h, h3, h4⟩
        rcases Vault.sync_cases c w now sample with ⟨e, _⟩ | e | ⟨e, _⟩ <;> rw [e]
        · refine ⟨fun hl => .inr (hc fun hf => ?_), nofun⟩
          simp only [Vault.commit, decide_eq_true hf, ite_true] at hl
          cases hl
        · refine ⟨nofun, fun p hp hcar => ?_⟩
          simp only [Vault.trip, Option.some.injEq] at hp
          subst hp
          exact hc (of_decide_eq_false hcar)
        · exact ⟨h1', h2'⟩
      | confirm now expected =>
        obtain ⟨p, hp, _, _, _, _, rfl⟩ := Vault.confirm_spec ha
        refine ⟨fun hl => .inr (h2' p hp ?_), nofun⟩
        cases hcar : p.carried
        · rfl
        · simp [Vault.commit, hcar] at hl
      | updateOracle j new =>
        simp only [Vault.act, Vault.updateOracle, Option.ite_none_right_eq_some,
          Option.some.injEq] at ha
        obtain ⟨_, rfl⟩ := ha
        exact ⟨h1', nofun⟩)
    as [] v v' ⟨fun _ => .inl rfl, by simp [h.pending]⟩ hr
  simpa using this.1 hlive

/-- **Prices never go back in time**, whoever calls what. -/
theorem prices_never_go_back_in_time {v v' : Vault} {as : List Act} (h : v.Sound)
    (hr : v.play c as = some v') (i : Nat) : v.time i ≤ v'.time i := by
  refine (Vault.play_induct (c := c) (P := fun _ w => w.Sound ∧ v.time i ≤ w.time i)
    (fun _ a w w' ⟨hw, hi⟩ ha => ⟨Vault.act_sound hw ha, Nat.le_trans hi ?_⟩)
    as [] v v' ⟨h, Nat.le_refl _⟩ hr).2
  cases a with
  | trade op => rw [(Vault.trade_spec ha).2.2.1]; exact Nat.le_refl _
  | sync now sample =>
    simp only [Vault.act, Option.some.injEq] at ha
    subst ha
    rcases Vault.sync_cases c w now sample with ⟨e, _⟩ | e | ⟨e, _⟩ <;> rw [e]
    · exact candidate_time w.accepted _ i
    · exact Nat.le_refl _
    · exact Nat.le_refl _
  | confirm now expected =>
    obtain ⟨p, hp, _, _, _, _, rfl⟩ := Vault.confirm_spec ha
    exact hw.pending_time p hp i
  | updateOracle j new =>
    simp only [Vault.act, Vault.updateOracle, Option.ite_none_right_eq_some,
      Option.some.injEq] at ha
    obtain ⟨_, rfl⟩ := ha
    exact Nat.le_refl _

/-- **Accepted prices stay within the admin's bounds** for as long as the admin leaves the oracle
settings alone, whatever the feeds report and whatever the admin confirms. -/
theorem prices_stay_within_bounds {v v' : Vault} {as : List Act} (h : v.Initial c)
    (hr : v.play c as = some v') (hleft : ∀ i new, .updateOracle i new ∉ as) {i : Nat}
    (hi : i < c.assets) :
    v.feeds.minPrice i ≤ v'.books.price i ∧ v'.books.price i ≤ v.feeds.maxPrice i := by
  refine (Vault.play_induct (c := c)
    (P := fun done w => (∀ i new, .updateOracle i new ∉ done) → w.feeds = v.feeds ∧
      v.feeds.minPrice i ≤ w.books.price i ∧ w.books.price i ≤ v.feeds.maxPrice i)
    (fun done a w w' hw hact hno => ?_)
    as [] v v' (fun _ => ⟨rfl, h.bounds i hi⟩) hr (by simpa using hleft)).2
  obtain ⟨hf, hb⟩ := hw fun j new hm => hno j new (List.mem_append_left _ hm)
  cases a with
  | trade op =>
    obtain ⟨_, _, _, _, e1, e2, _⟩ := Vault.trade_spec hact
    rw [e1, e2]; exact ⟨hf, hb⟩
  | sync now sample =>
    simp only [Vault.act, Option.some.injEq] at hact
    subst hact
    rcases Vault.sync_cases c w now sample with ⟨e, hin, _⟩ | e | ⟨e, _⟩ <;> rw [e]
    · refine ⟨hf, ?_⟩
      cases hfr : fresh w.accepted (usable w.feeds now sample) i with
      | none =>
        have e : (candidate w.accepted (usable w.feeds now sample)).price i = w.books.price i := by
          simp only [candidate, hfr]; rfl
        simp only [Vault.commit, State.revalue, e]; exact hb
      | some r => rw [← hf]; exact hin i hi (by rw [hfr]; rfl)
    · exact ⟨hf, hb⟩
    · exact ⟨hf, hb⟩
  | confirm now expected =>
    obtain ⟨p, _, _, _, hin, _, rfl⟩ := Vault.confirm_spec hact
    exact ⟨hf, hf ▸ hin i hi⟩
  | updateOracle j new => exact absurd (by simp) (hno j new)

/-! ## When prices move -/

/-- **Displayed prices change in only two ways**: a sync whose reading passed the breaker, or the
admin confirming the reading that waits. Trades, a tripped sync and new oracle settings leave them
alone. -/
theorem prices_change_two_ways {v v' : Vault} {a : Act} (ha : v.act c a = some v')
    (hne : v'.accepted ≠ v.accepted) :
    (∃ now sample, a = .sync now sample ∧
        (sync c v.feeds.toLimits v.books.pool now v.valuation (usable v.feeds now sample)).1
          = .applied) ∨
      ∃ now expected p, a = .confirm now expected ∧ v.pending = some p ∧
        v'.accepted = p.snapshot := by
  cases a with
  | trade op =>
    obtain ⟨_, _, ht, _, _, hpr, _⟩ := Vault.trade_spec ha
    exact absurd (by simp only [Vault.accepted, ht, hpr]) hne
  | sync now sample =>
    refine .inl ⟨now, sample, rfl, ?_⟩
    simp only [Vault.act, Option.some.injEq] at ha
    subst ha
    cases ho : (sync c v.feeds.toLimits v.books.pool now v.valuation
      (usable v.feeds now sample)).1 with
    | applied => rfl
    | tripped =>
      refine absurd ?_ hne
      have h1 := (tripped_sync_freezes ho).1
      rw [← Vault.sync_is_sync] at h1
      exact h1
  | confirm now expected =>
    obtain ⟨p, hp, _, _, _, _, rfl⟩ := Vault.confirm_spec ha
    exact .inr ⟨now, expected, p, rfl, hp, rfl⟩
  | updateOracle i new =>
    simp only [Vault.act, Vault.updateOracle, Option.ite_none_right_eq_some,
      Option.some.injEq] at ha
    obtain ⟨_, rfl⟩ := ha
    exact absurd rfl hne

/-- After a sync the status is `Tripped` exactly if the breaker tripped. -/
theorem Vault.sync_status {v : Vault} (h : v.Sound) (now : Nat)
    (sample : Nat → Option (Nat × Nat)) :
    (v.sync c now sample).status = .tripped ↔
      (Elastic.sync c v.feeds.toLimits v.books.pool now v.valuation
        (usable v.feeds now sample)).1 = .tripped := by
  have commit : ∀ new carried, (v.commit c new carried).status ≠ .tripped := fun new carried => by
    simp only [Vault.commit]; split <;> exact nofun
  simp only [Vault.sync, Elastic.sync, show v.valuation.accepted = v.accepted from rfl]
  by_cases hb : InBounds c v.feeds.toLimits v.accepted (usable v.feeds now sample) ∧
      navOf c v.books.pool (candidate v.accepted (usable v.feeds now sample)).price < i128Limit
  · rw [ite_eq_left hb, ite_eq_left hb]
    by_cases hcalm : Calm c v.feeds.toLimits v.books.pool v.accepted
        (candidate v.accepted (usable v.feeds now sample))
    · rw [ite_eq_left hcalm, ite_eq_left hcalm]
      exact ⟨fun h => absurd h (commit _ _), nofun⟩
    rw [ite_eq_right hcalm, ite_eq_right hcalm]
    cases hp : v.pending with
    | none => simp only [Vault.valuation, hp, Option.map]; exact ⟨fun _ => trivial, fun _ => rfl⟩
    | some p =>
      simp only [Vault.valuation, hp, Option.map]
      split
      · split
        · exact ⟨fun h => absurd h (commit _ _), nofun⟩
        · exact ⟨fun _ => rfl, fun _ => h.pending_tripped (by rw [hp]; exact nofun)⟩
      · exact ⟨fun _ => rfl, fun _ => rfl⟩
  · rw [ite_eq_right hb, ite_eq_right hb]; exact ⟨fun _ => rfl, fun _ => rfl⟩

/-- **A tripped valuation is freed only by a sync, or by the admin confirming the reading that
waits.** If none waits, because a redemption froze the valuation or the admin changed the oracle
settings, only a sync can free it. -/
theorem only_a_check_frees_a_tripped_valuation {v v' : Vault} {a : Act}
    (ha : v.act c a = some v') (h : v.status = .tripped) (h' : v'.status ≠ .tripped) :
    (∃ now sample, a = .sync now sample) ∨
      (v.pending ≠ none ∧ ∃ now expected, a = .confirm now expected) := by
  cases a with
  | trade op =>
    rcases (Vault.trade_spec ha).2.2.2.2.2.2.1 with e | e
    · exact absurd (e.trans h) h'
    · exact absurd e h'
  | sync now sample => exact .inl ⟨now, sample, rfl⟩
  | confirm now expected =>
    obtain ⟨p, hp, _⟩ := Vault.confirm_spec ha
    exact .inr ⟨by rw [hp]; exact nofun, now, expected, rfl⟩
  | updateOracle i new =>
    simp only [Vault.act, Vault.updateOracle, Option.ite_none_right_eq_some,
      Option.some.injEq] at ha
    obtain ⟨_, rfl⟩ := ha
    exact absurd h h'

/-! ## The admin -/

/-- **What confirming does.** The admin can only accept the reading that waits, all of it, named by
its NAV, within the hour and within bounds. NAV is then worked out from what the vault holds now. -/
theorem confirm_accepts_the_waiting_reading {v v' : Vault} {now expected : Nat}
    (h : v.confirm c now expected = some v') :
    ∃ p, v.pending = some p ∧ p.nav = expected ∧ v'.accepted = p.snapshot ∧
      now ≤ p.trippedAt + pendingExpiry ∧
      (∀ i, i < c.assets → v.feeds.minPrice i ≤ v'.books.price i ∧
        v'.books.price i ≤ v.feeds.maxPrice i) ∧
      Fresh c v'.books ∧ v'.books.nav < i128Limit ∧ v'.pending = none ∧
      v'.status = if p.carried then .carried else .live := by
  obtain ⟨p, hp, h1, h2, h3, h4, rfl⟩ := Vault.confirm_spec h
  exact ⟨p, hp, h1, rfl, h2, h3, rfl, h4, rfl, rfl⟩

/-- **New oracle settings move no price, no balance and no status.** They drop the reading that
waits. -/
theorem update_oracle_changes_no_value {v v' : Vault} {i : Nat} {new : Feed}
    (h : v.updateOracle c i new = some v') :
    v'.books = v.books ∧ v'.time = v.time ∧ v'.status = v.status ∧ v'.pending = none ∧
      ∀ j, j ≠ i → v'.feeds.minPrice j = v.feeds.minPrice j ∧
        v'.feeds.maxPrice j = v.feeds.maxPrice j ∧
        v'.feeds.maxDeviation j = v.feeds.maxDeviation j ∧
        v'.feeds.maxStale j = v.feeds.maxStale j := by
  simp only [Vault.updateOracle, Option.ite_none_right_eq_some, Option.some.injEq] at h
  obtain ⟨_, rfl⟩ := h
  exact ⟨rfl, rfl, rfl, rfl, fun j hj =>
    ⟨upd_other hj, upd_other hj, upd_other hj, upd_other hj⟩⟩

/-- **Neither the admin nor a sync can move anyone's assets.** Tokens, shares, claims and weUSD stay
where they are: only prices, NAV, the status and the oracle settings can change. -/
theorem admin_moves_no_assets {v v' : Vault} {a : Act} (ha : v.act c a = some v')
    (h : ∀ op, a ≠ .trade op) : v'.books.holdings = v.books.holdings := by
  cases a with
  | trade op => exact absurd rfl (h op)
  | sync now sample =>
    simp only [Vault.act, Option.some.injEq] at ha
    subst ha
    rcases Vault.sync_cases c v now sample with ⟨e, _⟩ | e | ⟨e, _⟩ <;> rw [e] <;> rfl
  | confirm now expected =>
    obtain ⟨p, _, _, _, _, _, rfl⟩ := Vault.confirm_spec ha
    rfl
  | updateOracle i new => rw [(update_oracle_changes_no_value ha).1]

/-- **`Live` does not expire.** Nothing but a sync or the admin looks at the clock. However long
nobody calls `sync_rebase`, trades go on at the last accepted prices, and the status stays what it
was unless NAV stops fitting in an `i128`. `snapshot_min_obs_ts` tells how old the prices are. -/
theorem live_does_not_expire {v v' : Vault} {as : List Act} (hr : v.play c as = some v')
    (h : ∀ a, a ∈ as → ∃ op, a = .trade op) :
    v'.accepted = v.accepted ∧ (v'.status = v.status ∨ v'.status = .tripped) := by
  refine Vault.play_induct (c := c)
    (P := fun done w => (∀ a, a ∈ done → ∃ op, a = .trade op) →
      w.accepted = v.accepted ∧ (w.status = v.status ∨ w.status = .tripped))
    (fun done a w w' hw ha hd => ?_)
    as [] v v' (fun _ => ⟨rfl, .inl rfl⟩) hr (by simpa using h)
  obtain ⟨h1, h2⟩ := hw fun x hx => hd x (List.mem_append_left _ hx)
  obtain ⟨op, rfl⟩ := hd a (by simp)
  obtain ⟨_, _, ht, _, _, hpr, hst, _⟩ := Vault.trade_spec ha
  refine ⟨by rw [← h1]; simp only [Vault.accepted, ht, hpr], ?_⟩
  rcases hst with e | e
  · rw [e]; exact h2
  · exact .inr e

end Elastic
