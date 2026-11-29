import { Alert, Button, Box, Text } from '@mantine/core';
import { IconLock } from '@tabler/icons-react';
import { useOffline } from '../context/OfflineContext';
import { isSiteOwner } from '../lib/constants';
import { useState, useCallback, useMemo, useEffect, useRef } from 'react';
import { useAuth } from '../context/AuthContext';
import { showStatusNotification as toast } from '../lib/notifications';
import { useI18n } from '../context/I18nContext';
import { useSwipe } from '../hooks/useSwipe';
import { useKeyboardShortcuts } from '../hooks/useKeyboardShortcuts';
import { useLocalStorage } from '@mantine/hooks';
import { useWakeLock } from '../hooks/useWakeLock';
import { useSetlistPlayer } from '../hooks/useSetlistPlayer';
import { useFontScale } from '../hooks/useFontScale';
import { useTwoCol } from '../hooks/useTwoCol';
import { ChordSheet } from '../components/ChordSheet';
import type { ToolbarProps } from '../components/Toolbar';
import { usePlaybackLayout } from '../hooks/usePlaybackLayout';
import { PlaybackTopBar } from '../components/PlaybackTopBar';
import { PlaybackDock, type PlaybackNav } from '../components/PlaybackDock';
import { PlaybackMoreMenu } from '../components/PlaybackMoreMenu';
import { SectionBar } from '../components/SectionBar';
import { useSongSections } from '../hooks/useSongSections';
import { useLiveSession } from '../hooks/useLiveSession';
import { LiveBar } from '../components/LiveBar';
import { SoundButtons, type SoundMode } from '../components/MetronomeControl';
import { usePad } from '../hooks/usePad';
import { useMetronome } from '../hooks/useMetronome';
import { SettingsPanel } from '../components/SettingsPanel';
import { EmptyState } from '../components/EmptyState';
import { SetlistEntryEditor } from '../components/SetlistEntryEditor';
import { Loading } from '../components/Loading';
import { clampFontSize, autoFit } from '../lib/chords';
import { useRenderedChords } from '../hooks/useRenderedChords';
import { useSetlistPreferences } from '../hooks/useSetlistPreferences';
import { stepKey } from '../lib/keys';
import { entryContent, entryStartKey } from '../lib/setlistKeys';
import { songEditFromSetlist } from '../lib/songEditRoute';
import { usePdfExport } from '../hooks/usePdfExport';
import type { Navigate } from '../lib/routes';

interface SetlistPlayViewProps {
  setlistId: number | string;
  isLocal?: boolean;
  initialIndex?: number;
  navigate: Navigate;
}

export function SetlistPlayView({ setlistId, isLocal: _isLocal, initialIndex, navigate }: SetlistPlayViewProps) {
  const { t } = useI18n();

  const { readOnly, online } = useOffline();
  const [editing, setEditing] = useState(false);

  // Global setlist settings
  const [slNashville, setSlNashville] = useState(false);
  const [slHideYt, setSlHideYt] = useState(false);
  const fontScale = useFontScale();
  const twoColState = useTwoCol();
  const layout = usePlaybackLayout();

  const { loadError, setlist, entry, index, total, goTo, prev, next, exit, updateEntry, applyKeys, applyTempos, isModified, saveOnline, saveLocal } = useSetlistPlayer({
    setlistId,
    isLocal: _isLocal,
    initialIndex,
    navigate,
    onNavigate: () => {
      setEditing(false);
    },
  });

  const content = entry ? entryContent(entry) : '';
  // Starts at the song's tempo; a new song stops it and loads that song's tempo.
  const metronome = useMetronome(entry?.metronome_bpm ?? entry?.bpm, entry?.metronome_beats, entry?.entry_id);

  const { user, isAdmin } = useAuth();
  const isOwner = setlist?.user_id && user && setlist.user_id === user.id;

  // Live session: the leader's taps move everyone's screen. Public, server-backed setlists only.
  const liveEnabled = !!setlist && !setlist.isLocal && setlist.visibility !== 'private' && online && !!user;
  const live = useLiveSession({ setlistId, enabled: liveEnabled, token: user?.token });
  const ownerChurch = (setlist as { owner_church_id?: number | null } | null)?.owner_church_id;
  const churchLeader = isAdmin && (isSiteOwner(user?.role) || ownerChurch == null || ownerChurch === user?.church_id);
  const canLead = !!user && liveEnabled && (!!isOwner || churchLeader);
  const syncing = !!live.remote?.active && live.following && !live.leading;
  const [keepScreenOn, setKeepScreenOn] = useLocalStorage({ key: 'cv_keep_screen_on', defaultValue: true, getInitialValueInEffect: false });
  const wakeLock = useWakeLock(keepScreenOn && !!setlist);

  // Effective values for current entry
  const globalPrefs = useMemo(() => ({
    nashville: slNashville,
    twoCol: twoColState.twoCol,
    fontSize: fontScale.fontSize,
    hideYt: slHideYt,
  }), [slNashville, twoColState.twoCol, fontScale.fontSize, slHideYt]);

  const effectivePrefs = useSetlistPreferences(entry, globalPrefs);
  const effNum = effectivePrefs.nashville;
  const effTwoCol = effectivePrefs.twoCol;
  const effFont = effectivePrefs.fontSize;
  const hideYt = effectivePrefs.hideYt;
  const { renderedHtml, currentKey: keyDisplay, hasKey } = useRenderedChords(content, entry?.target_key, !!effNum);
  const songSections = useSongSections(editing || entry?.is_private_placeholder ? '' : renderedHtml);
  const showSections = (layout !== 'desktop' || live.leading) && !editing && songSections.sections.length > 1;

  // Follower: go where the leader is. The section jump waits until the new song's sections are on screen.
  const [target, setTarget] = useState<{ index: number; section: number } | null>(null);
  const remoteSeq = live.remote?.seq;
  useEffect(() => {
    const r = live.remote;
    if (!r?.active || !live.following || live.leading) return;
    setTarget({ index: r.index, section: r.section });
    if (r.index !== index) goTo(r.index);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- react to each new leader move, not to every render
  }, [remoteSeq, live.following, live.leading]);
  useEffect(() => {
    if (!target || target.index !== index || songSections.forHtml !== renderedHtml) return;
    const { section } = target;
    const { jumpTo, sections } = songSections;
    // Not cancelled on re-render: clearing the target re-renders straight away.
    window.setTimeout(() => {
      if (section >= 0 && section < sections.length) jumpTo(section);
      else window.scrollTo({ top: 0, behavior: 'smooth' });
    }, 80);
    setTarget(null);
  }, [target, index, songSections, renderedHtml]);

  // Leader: changing song tells everyone (top of the song).
  const { leading, publish } = live;
  useEffect(() => { if (leading) publish(index, -1); }, [index, leading, publish]);

  // Leader: share the metronome while leading, so followers who opted in hear the same beat.
  const { publishMetronome } = live;
  const leaderStart = leading && metronome.running ? metronome.startedAt : null;
  useEffect(() => {
    publishMetronome(leaderStart != null ? { bpm: metronome.bpm, beats: metronome.beatsPerBar, startedAt: leaderStart } : null);
  }, [publishMetronome, leaderStart, metronome.bpm, metronome.beatsPerBar]);

  // Follower: the metronome starts, stops and keeps the beat with the leader's. It is on by default;
  // each member can turn the sound off on their phone (the beat light keeps going).
  const followerLive = !!live.remote?.active && !live.leading;
  const remoteMetro = followerLive ? live.remote?.metronome ?? null : null;
  // Re-synced when the phone starts allowing sound: its audio clock stood still until then.
  const remoteMetroKey = remoteMetro ? `${remoteMetro.bpm}/${remoteMetro.beats}/${remoteMetro.startedAt}/${metronome.audioRunning}` : '';
  const syncedMetroKey = useRef('');
  useEffect(() => {
    if (!remoteMetro) {
      // While following, this phone clicks only with the leader.
      if ((syncedMetroKey.current || followerLive) && metronome.running) metronome.stop();
      syncedMetroKey.current = '';
      return;
    }
    if (metronome.running && syncedMetroKey.current === remoteMetroKey) return;
    syncedMetroKey.current = remoteMetroKey;
    metronome.startAt(live.toLocalTime(remoteMetro.startedAt), remoteMetro.bpm, remoteMetro.beats);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the leader's metronome, not on every update
  }, [remoteMetroKey, metronome.running, index, followerLive]);
  // On by default: the metronome runs on every song of the setlist without a tap (the leader's, or
  // your own when not following). "Metronome on this phone" in Settings silences it on one phone
  // only; a leader who silences theirs still sends the beat to everyone. The button stops it for
  // the current song; the next song starts it again.
  const [stoppedFor, setStoppedFor] = useState<number | string | null>(null);
  const autoMetronome = metronome.supported && !followerLive && !editing && !!entry && !entry.is_private_placeholder;
  const entryId = entry?.entry_id;
  useEffect(() => {
    if (!autoMetronome || metronome.running || stoppedFor === entryId) return;
    metronome.start();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- start once per song / after each stop
  }, [autoMetronome, metronome.running, stoppedFor, entryId]);
  // Started before the phone allowed sound: restart when it does, so the beat sent to the team
  // matches the clicks heard here.
  const audioWasRunning = useRef(metronome.audioRunning);
  useEffect(() => {
    const nowRunning = metronome.audioRunning;
    if (nowRunning && !audioWasRunning.current && autoMetronome && metronome.running) metronome.start();
    audioWasRunning.current = nowRunning;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when sound becomes available
  }, [metronome.audioRunning]);
  const setSongMetronome = useCallback((on: boolean) => {
    if (on) { setStoppedFor(null); metronome.start(); } else { setStoppedFor(entryId ?? null); metronome.stop(); }
  }, [metronome, entryId]);

  // What this phone plays: the metronome click (default), a pad in the song's key, or nothing.
  // Only this phone; the beat keeps running underneath, so a leader on pad still sends the click.
  const pad = usePad(entry?.is_private_placeholder ? null : keyDisplay);
  const soundMode: SoundMode = pad.on ? 'pad' : metronome.sound ? 'metronome' : 'off';
  const setSoundMode = useCallback((mode: SoundMode) => {
    metronome.setSound(mode === 'metronome');
    pad.setOn(mode === 'pad');
    if (mode === 'metronome') metronome.unlock();
  }, [metronome, pad]);

  // Phones play sound only after a tap on the page: the first tap anywhere turns it on.
  const { unlock: unlockAudio } = metronome;
  const { unlock: unlockPad } = pad;
  const padLocked = pad.on && !pad.audioRunning;
  useEffect(() => {
    if (!metronome.supported || (metronome.audioRunning && !padLocked)) return;
    const onGesture = () => { unlockAudio(); if (padLocked) unlockPad(); };
    window.addEventListener('pointerdown', onGesture, true);
    window.addEventListener('keydown', onGesture, true);
    return () => { window.removeEventListener('pointerdown', onGesture, true); window.removeEventListener('keydown', onGesture, true); };
  }, [metronome.supported, metronome.audioRunning, padLocked, unlockAudio, unlockPad]);

  // A follower who moves on their own stops following until they tap Re-sync.
  const pauseIfSyncing = useCallback(() => { if (syncing) live.setFollowing(false); }, [syncing, live]);
  const jumpToSection = useCallback((i: number) => {
    songSections.jumpTo(i);
    if (live.leading) live.publish(index, i);
    else pauseIfSyncing();
  }, [songSections, live, index, pauseIfSyncing]);
  const userPrev = useCallback(() => { pauseIfSyncing(); prev(); }, [pauseIfSyncing, prev]);
  const userNext = useCallback(() => { pauseIfSyncing(); next(); }, [pauseIfSyncing, next]);
  const stepSection = useCallback((dir: 1 | -1) => {
    const n = songSections.sections.length;
    if (!n) return;
    jumpToSection(Math.min(n - 1, Math.max(0, songSections.active + dir)));
  }, [songSections, jumpToSection]);

  // Every phone with this setlist open takes the keys and tempos the leader sets, so the whole team plays together.
  const remoteKeys = live.remote?.keys;
  useEffect(() => { if (remoteKeys) applyKeys(remoteKeys); }, [remoteKeys, applyKeys]);
  const remoteTempos = live.remote?.tempos;
  useEffect(() => { if (remoteTempos) applyTempos(remoteTempos); }, [remoteTempos, applyTempos]);

  // The leader's tempo change: applied at once here, sent (and saved) after a short pause so that
  // tapping + several times sends one change.
  const { setTempo: sendTempo } = live;
  const tempoTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(tempoTimer.current), []);
  const setEntryTempo = useCallback((bpm: number | null, beats: number | null) => {
    if (!entry || !canLead) return;
    const id = entry.entry_id;
    updateEntry({ metronome_bpm: bpm, metronome_beats: beats });
    window.clearTimeout(tempoTimer.current);
    tempoTimer.current = window.setTimeout(() => {
      void sendTempo(id, bpm, beats).then((ok) => {
        if (ok) applyTempos({ [id]: { bpm, beats } });
        else toast('The tempo could not be saved for everyone. Check the connection and try again.', 'error');
      });
    }, 600);
  }, [entry, canLead, updateEntry, sendTempo, applyTempos]);

  // A key change by the leader (owner or church admin) is saved for everyone and remembered as their key.
  const { setKey: sendKey } = live;
  const setEntryKey = useCallback((key: string | null) => {
    if (!entry) return;
    const before = entry.target_key ?? null;
    updateEntry({ target_key: key });
    if (!canLead) return;
    const id = entry.entry_id;
    void sendKey(id, key).then((ok) => {
      if (ok) applyKeys({ [id]: key });
      else { applyKeys({ [id]: before }); toast('The key could not be saved for everyone. Check the connection and try again.', 'error'); }
    });
  }, [entry, updateEntry, canLead, sendKey, applyKeys]);

  // Key stepping
  const stepEntryKey = useCallback((direction: 1 | -1) => {
    if (!entry) return;
    const current = entryStartKey(entry);
    if (!current) return;
    setEntryKey(stepKey(current, direction));
  }, [entry, setEntryKey]);

  // Per-song overrides
  const toggleEntryNum = useCallback((checked: boolean) => {
    if (!entry) return;
    const globalVal = slNashville;
    updateEntry({
      _num: (checked === !!globalVal) ? null : (checked ? 1 : 0),
    });
  }, [entry, slNashville, updateEntry]);

  const toggleEntryTwoCol = useCallback(() => {
    if (!entry) return;
    const nextVal = !effTwoCol;
    updateEntry({ _twoCol: nextVal === (!!twoColState.twoCol) ? null : nextVal });
  }, [entry, effTwoCol, twoColState.twoCol, updateEntry]);

  const changeEntryFont = useCallback((delta: number) => {
    if (!entry) return;
    const nextVal = clampFontSize(effFont + delta);
    updateEntry({ _font: nextVal === fontScale.fontSize ? null : nextVal });
  }, [entry, effFont, fontScale.fontSize, updateEntry]);

  // Key picker
  const pickKey = useCallback((targetKey: string) => setEntryKey(targetKey), [setEntryKey]);

  // Inline editor
  const openEditor = useCallback(() => {
    if (readOnly || !entry || setlist?.isLocal) return;
    setEditing(true);
  }, [entry, setlist, readOnly]);

  // Swipe
  const swipeRef = useSwipe({ onNext: userNext, onPrev: userPrev, enabled: !editing && !!setlist });

  // Keyboard shortcuts
  const shortcuts = useMemo(() => ({
    'ArrowLeft': (e: KeyboardEvent) => { e.preventDefault(); userPrev(); },
    'ArrowRight': (e: KeyboardEvent) => { e.preventDefault(); userNext(); },
    // Page turner pedals usually send PageDown / PageUp: step through sections.
    'PageDown': (e: KeyboardEvent) => { e.preventDefault(); stepSection(1); },
    'PageUp': (e: KeyboardEvent) => { e.preventDefault(); stepSection(-1); },
    'ArrowUp': (e: KeyboardEvent) => { e.preventDefault(); stepEntryKey(1); },
    'ArrowDown': (e: KeyboardEvent) => { e.preventDefault(); stepEntryKey(-1); },
    'n': () => { if (entry) toggleEntryNum(!effNum); },
    'N': () => { if (entry) toggleEntryNum(!effNum); },
    'e': (e: KeyboardEvent) => { e.preventDefault(); openEditor(); },
    'E': (e: KeyboardEvent) => { e.preventDefault(); openEditor(); },
    'Escape': () => { if (editing) setEditing(false); else exit(); },
  }), [userPrev, userNext, stepSection, stepEntryKey, entry, effNum, toggleEntryNum, openEditor, editing, exit]);

  useKeyboardShortcuts(shortcuts, !!setlist);

  const resetFont = () => {
    fontScale.resetFontSize();
    if (entry) updateEntry({ _font: null });
  };

  const exportPdf = usePdfExport();
  const handleExportAllPdf = () => {
    if (!setlist) return;
    void exportPdf('Setlist PDF exported', async () => (await import('../lib/pdf-export')).exportSetlistPdf(setlist, {
      nashville: slNashville, fontSize: fontScale.fontSize,
    }));
  };

  const doFit = () => {
    const result = autoFit();
    updateEntry({
      _font: result.fontSize === fontScale.fontSize ? null : result.fontSize,
      _twoCol: result.twoCol === !!twoColState.twoCol ? null : result.twoCol
    });
    window.scrollTo(0, 0);
  };

  if (loadError) {
    return (
      <Alert title="Setlist unavailable" color="red">
        {loadError}
        {user
          ? <Button mt="sm" display="block" onClick={() => navigate('setlists')}>Back to setlists</Button>
          : <Button mt="sm" display="block" onClick={() => navigate('auth')}>Sign in</Button>}
      </Alert>
    );
  }
  if (!setlist) return <Loading />;
  if (!entry) return <EmptyState text={t('setlist.noSongsYet')} />;

  const resetEntryLayout = () => { if (entry) updateEntry({ _font: null, _twoCol: null }); };
  const canReset = entry._font != null || entry._twoCol != null;
  const toolbar: ToolbarProps = {
    currentKey: keyDisplay,
    nashville: !!effNum,
    nashvilleDisabled: !hasKey,
    onNashvilleChange: toggleEntryNum,
    twoCol: !!effTwoCol,
    onTwoColToggle: toggleEntryTwoCol,
    fontSize: effFont || 0,
    onFontChange: changeEntryFont,
    onReset: resetEntryLayout,
    onPickKey: pickKey,
    onAutoFit: doFit,
    onSaveOnline: !readOnly && isOwner && !canLead ? saveOnline : undefined,
    leaderKey: canLead,
    tempo: {
      bpm: metronome.bpm,
      beats: metronome.beatsPerBar,
      onChange: canLead ? setEntryTempo : undefined,
      ...(followerLive ? {} : { running: metronome.running, onRunningChange: setSongMetronome, forEveryone: live.leading }),
    },
    onSaveLocal: readOnly ? undefined : saveLocal,
    onExportPdf: handleExportAllPdf,
    settingsPanel: (
      <SettingsPanel
        nashville={slNashville}
        onNashvilleChange={setSlNashville}
        hideYt={slHideYt}
        onHideYtChange={setSlHideYt}
        twoCol={twoColState.twoCol}
        onTwoColChange={twoColState.setTwoColTo}
        fontSize={fontScale.fontSize}
        onFontChange={fontScale.changeFontSize}
        onFontReset={resetFont}
        keepScreenOn={wakeLock.supported ? keepScreenOn : undefined}
        onKeepScreenOnChange={wakeLock.supported ? setKeepScreenOn : undefined}
        soundMode={metronome.supported ? soundMode : undefined}
        onSoundModeChange={setSoundMode}
        metronomeVolume={metronome.volume}
        onMetronomeVolumeChange={metronome.setVolume}
        padVolume={pad.volume}
        onPadVolumeChange={pad.setVolume}
        padTone={pad.tone}
        onPadToneChange={pad.setTone}
        onPadToneReset={pad.resetTone}
        padPhoneSpeaker={pad.phoneSpeaker}
        onPadPhoneSpeakerChange={pad.setPhoneSpeaker}
      />
    ),
    isModified,
    renderKey: index,
    overrides: { num: entry._num != null, twoCol: entry._twoCol != null, font: entry._font != null },
    canReset,
  };
  const editSong = user && !readOnly && !entry.is_private_placeholder
    ? () => navigate('song-edit', songEditFromSetlist(entry.song_id, 'setlist-play', setlistId, index))
    : undefined;
  const nav: PlaybackNav = { onPrev: userPrev, onNext: userNext, hasPrev: index > 0, hasNext: index < total - 1 };
  // Say why live sync is not offered, instead of silently showing nothing.
  const liveNotice = (() => {
    if (live.leading || live.remote?.active || (canLead && live.status === 'connected')) return null;
    if (setlist.isLocal) return 'Saved on this device only: live sync needs a setlist saved online as Public.';
    if (setlist.visibility === 'private') return isOwner || isAdmin ? 'This setlist is Private: make it Public to use live sync.' : null;
    if (!online) return 'Offline: live sync needs the network.';
    if (live.status === 'unavailable') return "Live sync isn't available on this server (it may need updating).";
    if (live.status === 'connecting') return 'Connecting to live sync\u2026';
    if (live.status === 'connected') return 'Live: waiting for the leader. Your screen will follow when they start.';
    return null;
  })();
  const liveBar = (
    <LiveBar remote={live.remote} status={live.status} leading={live.leading} following={live.following} canLead={canLead} error={live.error} notice={liveNotice}
      onStartLeading={() => void live.startLeading(index, songSections.sections.length ? songSections.active : -1)}
      onStopLeading={() => void live.stopLeading()}
      onPause={() => live.setFollowing(false)} onResync={() => live.setFollowing(true)} />
  );
  const sectionBar = showSections
    ? <SectionBar sections={songSections.sections} active={songSections.active} onJump={jumpToSection} />
    : null;
  const hasLive = live.leading || !!live.remote?.active || (canLead && live.status === 'connected') || !!liveNotice;
  const more = (
    <PlaybackMoreMenu nashville={!!effNum} nashvilleDisabled={toolbar.nashvilleDisabled} onNashvilleChange={toggleEntryNum}
      onExportPdf={handleExportAllPdf} onReset={resetEntryLayout} canReset={canReset}
      bpm={entry.bpm} youtubeUrl={hideYt ? null : entry.youtube_url} onEdit={editSong} />
  );

  return (
    <div ref={swipeRef} className={`setlist-play-container${layout === 'desktop' ? '' : ' has-dock'}${showSections ? ' has-sections' : ''}${hasLive ? ' has-live' : ''}`}>
      <PlaybackTopBar layout={layout} title={entry.title} position={layout === 'desktop' ? `${index + 1} of ${total}, ${setlist.name}` : `${index + 1} of ${total} \u00b7 Key ${keyDisplay || '?'}`}
        nav={nav} onExit={exit} toolbar={toolbar} more={more}
        bpm={entry.bpm} youtubeUrl={hideYt ? null : entry.youtube_url} onEdit={editSong}
        metronome={<SoundButtons m={metronome} pad={pad} padKey={keyDisplay} mode={soundMode} onModeChange={setSoundMode}
          following={followerLive} compact={layout !== 'desktop'} />} />
      {layout === 'desktop' && hasLive && <div className="live-desktop" data-no-swipe>{liveBar}{sectionBar}</div>}


      {editing ? (
        <SetlistEntryEditor setlistId={setlist.id} entry={entry}
          onSaved={(saved) => { updateEntry({ content_override: saved }); setEditing(false); }}
          onCancel={() => setEditing(false)} />
      ) : (
        <>
          {entry?.is_private_placeholder ? (
            <Box mt={40}>
              <EmptyState icon={<IconLock size={56} aria-hidden />} text={entry.is_deactivated ? <>This song was deactivated<Text span display="block" size="sm" mt="xs">An admin can reactivate it from the Admin page.</Text></> : entry.not_downloaded ? "This song is not downloaded. Connect and refresh your library." : <>This song is private<Text span display="block" size="sm" mt="xs">The song owner has marked it as private.</Text></>} />
            </Box>
          ) : (
            <ChordSheet
              html={renderedHtml}
              twoCol={!!effTwoCol}
              fontSize={effFont || 0}
            />
          )}
        </>
      )}
      {layout !== 'desktop' && <PlaybackDock layout={layout} nav={nav} toolbar={toolbar}
        top={liveBar} sections={sectionBar} />}
    </div>
  );
}
