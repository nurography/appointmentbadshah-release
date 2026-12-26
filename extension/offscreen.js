async function playAudioFileOrBeep() {
  try {
    const audio = new Audio(chrome.runtime.getURL("sounds/payment-voice.mp3"));
    audio.volume = 0.9;
    await audio.play();
    return;
  } catch {
    // Fallback to Web Audio API dual chime when MP3 file is not bundled
  }

  const ctx = new AudioContext();
  const playTone = (freq, startOffset, duration) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(freq, ctx.currentTime + startOffset);
    gain.gain.setValueAtTime(0.25, ctx.currentTime + startOffset);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + startOffset + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(ctx.currentTime + startOffset);
    osc.stop(ctx.currentTime + startOffset + duration);
  };

  playTone(880, 0, 0.22);
  playTone(1174.66, 0.24, 0.35);
}

chrome.runtime.onMessage.addListener((message) => {
  if (message.target === "offscreen" && message.type === "PLAY_SOUND") {
    playAudioFileOrBeep().catch(() => {});
  }
});
