import { useCallback, useEffect, useRef, useState } from 'react';
import { CAMPS, nextCamp } from '../lib/camps';
import { DURATION, prefersCoarsePointer, prefersReducedMotion } from '../lib/motion';
import { percentBuilt } from '../lib/points';
import type { ViewAngle } from '../lib/project3d';
import { loadView, saveView } from '../lib/viewStore';
import { useStore } from '../state/store';
import { MountainCanvas } from './scene/MountainCanvas';
import { SyncChip } from './SyncChip';

export function Hero() {
  const { elevation, celebration, campReached, streak } = useStore();
  // The angle is remembered on this device under its own key; it is not part of the plan.
  const [savedView] = useState(() => loadView());
  const onViewChange = useCallback((view: ViewAngle | null) => void saveView(view), []);
  const [replay, setReplay] = useState(0);
  // The celebration toast shows from the render in which it arrives until its timer dismisses it.
  const [dismissedSeq, setDismissedSeq] = useState(0);
  const [campSeq, setCampSeq] = useState(0);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [coarse, setCoarse] = useState(false);
  const heroRef = useRef<HTMLElement>(null);
  const seq = celebration?.seq ?? 0;
  const percent = percentBuilt(elevation.progress);
  const atSummit = elevation.planned > 0 && elevation.earned >= elevation.planned;
  const upcoming = nextCamp(elevation.progress);
  const toNext = upcoming ? Math.max(1, Math.ceil(upcoming.at * elevation.planned - elevation.earned - 1e-9)) : 0;

  useEffect(() => {
    if (seq === 0) return;
    const reduced = prefersReducedMotion();
    setReducedMotion(reduced);
    setCoarse(prefersCoarsePointer());
    // Bring the mountain into view so the celebration is never played off-screen.
    const bringIntoView = () => {
      const top = heroRef.current?.getBoundingClientRect().top ?? 0;
      if (top < -1) window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' });
    };
    bringIntoView();
    // Checked once more shortly after, in case the page was still moving (a scroll already in flight) when this fired.
    const recheck = window.setTimeout(bringIntoView, 350);
    const timer = window.setTimeout(() => setDismissedSeq(seq), DURATION.toast);
    return () => {
      window.clearTimeout(recheck);
      window.clearTimeout(timer);
    };
  }, [seq]);

  const showCelebration = celebration !== null && celebration.seq > dismissedSeq;

  // A camp is announced once, quietly, the first time it is reached. One toast at a time:
  // if a celebration is showing, the camp note waits until that has cleared.
  const campReachedSeq = campReached?.seq ?? 0;
  const shownCamp = useRef(0);
  useEffect(() => {
    if (campReachedSeq === 0 || showCelebration || shownCamp.current >= campReachedSeq) return;
    shownCamp.current = campReachedSeq;
    setCampSeq(campReachedSeq);
    const timer = window.setTimeout(() => setCampSeq(0), DURATION.campToast);
    return () => {
      window.clearTimeout(timer);
      setCampSeq(0);
    };
  }, [campReachedSeq, showCelebration]);

  const camp = !showCelebration && campReached !== null && campSeq === campReached.seq ? CAMPS[campReached.index] : undefined;

  return (
    <header className="hero" ref={heroRef}>
      <MountainCanvas
        progress={elevation.progress}
        earned={elevation.earned}
        celebration={celebration}
        replay={replay}
        savedView={savedView}
        onViewChange={onViewChange}
      />
      <div className="hero-top">
        <h1>
          Summit <span>2027</span>
        </h1>
        <p className="hero-percent">
          <span aria-hidden="true"><strong>{percent}%</strong> built</span>
          <span className="hero-next">
            {upcoming ? `${upcoming.name} in ${toNext} ${toNext === 1 ? 'pt' : 'pts'}` : 'Summit reached'}
          </span>
          <SyncChip />
        </p>
      </div>

      <div className="hero-toast" role="status" aria-live="polite">
        {showCelebration && celebration && (
          <p key={`c${celebration.seq}`} className={celebration.kind === 'goal' ? 'toast toast-big' : 'toast'}>
            <strong>{celebration.kind === 'goal' ? 'Goal achieved' : 'Race finished'}</strong>
            <span>{celebration.title} · +{celebration.points} elevation.{reducedMotion ? '' : ' Enjoy the ride down.'}</span>
            {!reducedMotion && (
              <span className="toast-hint">{coarse ? 'Tap the mountain to skip the ride.' : 'Press Esc or click the mountain to skip the ride.'}</span>
            )}
          </p>
        )}
        {camp && campReached && (
          <p key={`k${campReached.seq}`} className="toast toast-quiet">
            <span>
              <strong>{camp.name} reached.</strong> {Math.round(camp.at * 100)}% of the planned elevation is behind you.
            </span>
          </p>
        )}
      </div>

      {atSummit && (
        <div className="hero-action">
          <button type="button" className="button button-primary" onClick={() => setReplay((n) => n + 1)}>
            Drop in from the summit
          </button>
        </div>
      )}

      <dl className="stats" aria-label="Elevation">
        <div>
          <dt>Elevation</dt>
          <dd>
            {elevation.earned}<span> / {elevation.planned} pts</span>
          </dd>
        </div>
        <div>
          <dt>Goals achieved</dt>
          <dd>
            {elevation.goalsAchieved}<span> / {elevation.goalsTotal}</span>
          </dd>
        </div>
        <div>
          <dt>Races finished</dt>
          <dd>
            {elevation.racesFinished}<span> / {elevation.racesTotal}</span>
          </dd>
        </div>
        <div>
          <dt>Check-in streak</dt>
          <dd>
            {streak}<span> {streak === 1 ? 'week' : 'weeks'}</span>
          </dd>
        </div>
      </dl>
    </header>
  );
}
