/**
 * voiceGuidance.js - Tamil & English Voice Guidance + Haptic Vibration
 * Uses built-in Web Speech API (speechSynthesis), Web Audio chimes, and navigator.vibrate
 * so Field Officers get hands-free audio + vibration feedback in bright sunlight.
 */
(function () {
    const STORAGE_KEY = 'tn_rfrl_voice_v1';
    let enabled = true;
    try {
        const saved = localStorage.getItem(STORAGE_KEY);
        if (saved === '0' || saved === 'false') enabled = false;
    } catch (e) {}

    let audioCtx = null;
    let cachedVoices = [];
    let lastWeakGpsTime = 0;
    let lastDistanceSpokenTime = 0;
    let lastDistanceBucket = null;
    let lastTargetPillar = null;

    function loadVoices() {
        if (!('speechSynthesis' in window)) return;
        try {
            cachedVoices = window.speechSynthesis.getVoices() || [];
        } catch (e) {}
    }

    if ('speechSynthesis' in window) {
        loadVoices();
        if (typeof window.speechSynthesis.onvoiceschanged !== 'undefined') {
            window.speechSynthesis.onvoiceschanged = loadVoices;
        }
    }

    function unlockAudio() {
        try {
            const Ctx = window.AudioContext || window.webkitAudioContext;
            if (Ctx && !audioCtx) {
                audioCtx = new Ctx();
            }
            if (audioCtx && audioCtx.state === 'suspended') {
                audioCtx.resume().catch(() => {});
            }
        } catch (e) {}
    }

    // Unlock audio on first user interaction (required on Android/iOS browsers)
    ['pointerdown', 'touchstart', 'click'].forEach(evt => {
        document.addEventListener(evt, unlockAudio, { once: true, passive: true });
    });

    function getLang() {
        if (typeof window.getAppLanguage === 'function') {
            return window.getAppLanguage() === 'ta' ? 'ta' : 'en';
        }
        try {
            return localStorage.getItem('tn_rfrl_lang_v1') === 'ta' ? 'ta' : 'en';
        } catch (e) {
            return 'en';
        }
    }

    function pickVoice(langCode) {
        if (!cachedVoices || cachedVoices.length === 0) loadVoices();
        if (!cachedVoices || cachedVoices.length === 0) return null;

        if (langCode === 'ta') {
            return (
                cachedVoices.find(v => /^ta[-_]?IN/i.test(v.lang)) ||
                cachedVoices.find(v => /^ta/i.test(v.lang)) ||
                null
            );
        }
        return (
            cachedVoices.find(v => /^en[-_]?IN/i.test(v.lang)) ||
            cachedVoices.find(v => /^en[-_]?(GB|US)/i.test(v.lang)) ||
            cachedVoices.find(v => /^en/i.test(v.lang)) ||
            null
        );
    }

    function vibrate(pattern) {
        if (!enabled) return;
        try {
            if (navigator && typeof navigator.vibrate === 'function') {
                navigator.vibrate(pattern);
            }
        } catch (e) {}
    }

    function playTone(kind) {
        if (!enabled) return;
        try {
            unlockAudio();
            if (!audioCtx) return;
            const now = audioCtx.currentTime;

            const beep = (freq, startOffset, dur, gainVal, type) => {
                const osc = audioCtx.createOscillator();
                const gain = audioCtx.createGain();
                osc.type = type || 'sine';
                osc.frequency.setValueAtTime(freq, now + startOffset);
                gain.gain.setValueAtTime(0.0001, now + startOffset);
                gain.gain.exponentialRampToValueAtTime(gainVal || 0.14, now + startOffset + 0.015);
                gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + dur);
                osc.connect(gain);
                gain.connect(audioCtx.destination);
                osc.start(now + startOffset);
                osc.stop(now + startOffset + dur + 0.02);
            };

            if (kind === 'save') {
                beep(587.33, 0, 0.11, 0.15, 'triangle');
                beep(880.0, 0.11, 0.16, 0.16, 'triangle');
            } else if (kind === 'alert') {
                beep(330.0, 0, 0.14, 0.18, 'sawtooth');
                beep(330.0, 0.2, 0.14, 0.18, 'sawtooth');
            } else {
                beep(740.0, 0, 0.1, 0.12, 'sine');
            }
        } catch (e) {}
    }

    function speak(enText, taText, opts = {}) {
        if (!enabled) return false;
        const lang = getLang();
        const text = lang === 'ta' ? (taText || enText) : (enText || taText);
        if (!text) return false;

        if (!('speechSynthesis' in window)) return false;
        try {
            if (opts.interrupt !== false) {
                window.speechSynthesis.cancel();
            }
            const utt = new SpeechSynthesisUtterance(text);
            utt.lang = lang === 'ta' ? 'ta-IN' : 'en-IN';
            const voice = pickVoice(lang);
            if (voice) utt.voice = voice;
            utt.rate = opts.rate || (lang === 'ta' ? 0.95 : 1.0);
            utt.pitch = opts.pitch || 1.0;
            utt.volume = 1.0;
            window.speechSynthesis.speak(utt);
            return true;
        } catch (e) {
            return false;
        }
    }

    function updateToggleUI() {
        const btns = document.querySelectorAll('.voice-toggle-btn');
        btns.forEach(btn => {
            btn.classList.toggle('is-active', enabled);
            btn.classList.toggle('is-muted', !enabled);
            const lbl = btn.querySelector('.voice-toggle-label');
            const ico = btn.querySelector('.voice-toggle-icon');
            if (lbl) {
                lbl.textContent = enabled ? 'Voice Guidance: ON' : 'Voice Guidance: OFF';
            }
            if (ico) {
                ico.className = enabled
                    ? 'fa-solid fa-volume-high voice-toggle-icon'
                    : 'fa-solid fa-volume-xmark voice-toggle-icon';
            }
        });
    }

    const VoiceGuidance = {
        isEnabled: function () {
            return enabled;
        },

        setEnabled: function (val) {
            enabled = !!val;
            try {
                localStorage.setItem(STORAGE_KEY, enabled ? '1' : '0');
            } catch (e) {}
            if (!enabled && 'speechSynthesis' in window) {
                try { window.speechSynthesis.cancel(); } catch (e) {}
            }
            updateToggleUI();
        },

        toggle: function () {
            this.setEnabled(!enabled);
            if (enabled) {
                this.playTone('save');
                this.vibrate([70, 40, 90]);
                this.speak('Voice guidance turned on.', 'குரல் வழிகாட்டுதல் இயக்கப்பட்டது.');
            }
            return enabled;
        },

        playTone: playTone,
        vibrate: vibrate,
        speak: speak,
        updateUI: updateToggleUI,

        announcePillarSaved: function (pillarNum, accMeters, isUpdate) {
            if (!enabled) return;
            playTone('save');
            vibrate([90, 45, 140]);

            const accVal = typeof accMeters === 'number' && !isNaN(accMeters)
                ? Math.max(0.1, accMeters).toFixed(1)
                : null;

            if (isUpdate) {
                const en = accVal
                    ? `Pillar ${pillarNum} updated. Accuracy ${accVal} meters.`
                    : `Pillar ${pillarNum} updated.`;
                const ta = accVal
                    ? `தூண் ${pillarNum} புதுப்பிக்கப்பட்டது. துல்லியம் ${accVal} மீட்டர்.`
                    : `தூண் ${pillarNum} புதுப்பிக்கப்பட்டது.`;
                speak(en, ta);
            } else {
                const en = accVal
                    ? `Pillar ${pillarNum} saved. Accuracy ${accVal} meters.`
                    : `Pillar ${pillarNum} saved.`;
                const ta = accVal
                    ? `தூண் ${pillarNum} பதிவு செய்யப்பட்டது. துல்லியம் ${accVal} மீட்டர்.`
                    : `தூண் ${pillarNum} பதிவு செய்யப்பட்டது.`;
                speak(en, ta);
            }
        },

        announceWeakGps: function (accMeters) {
            if (!enabled) return;
            const now = Date.now();
            if (now - lastWeakGpsTime < 30000) return; // 30s cooldown
            lastWeakGpsTime = now;

            const m = Math.round(accMeters || 0);
            playTone('alert');
            vibrate([180, 80, 180, 80, 180]);
            speak(
                `Warning! Weak GPS signal, accuracy ${m} meters. Stand under open sky.`,
                `எச்சரிக்கை! ஜி.பி.எஸ் சிக்னல் பலவீனமாக உள்ளது, ${m} மீட்டர். திறந்தவெளியில் நிற்கவும்.`
            );
        },

        announceNextPillarDistance: function (pillarNum, distMeters, forceSpeak) {
            if (!enabled || distMeters === null || distMeters === undefined || isNaN(distMeters)) return;
            const rounded = Math.round(distMeters);
            const now = Date.now();

            let bucket = 'far';
            if (rounded <= 5) bucket = 'arrived';
            else if (rounded <= 15) bucket = 'near15';
            else if (rounded <= 30) bucket = 'near30';
            else if (rounded <= 50) bucket = 'near50';
            else if (rounded <= 100) bucket = 'near100';

            const pillarChanged = lastTargetPillar !== pillarNum;
            const bucketChanged = lastDistanceBucket !== bucket;

            if (!forceSpeak) {
                if (bucket === 'far') return;
                if (!pillarChanged && !bucketChanged) return;
                if (now - lastDistanceSpokenTime < 15000) return;
            }

            lastTargetPillar = pillarNum;
            lastDistanceBucket = bucket;
            lastDistanceSpokenTime = now;

            if (rounded <= 5) {
                playTone('ping');
                vibrate([80, 40, 80]);
                speak(
                    `Arrived at Pillar ${pillarNum}.`,
                    `தூண் ${pillarNum} அருகில் வந்துவிட்டீர்கள்.`
                );
            } else {
                playTone('ping');
                if (rounded <= 20) vibrate([60, 40, 60]);
                speak(
                    `${rounded} meters to Pillar ${pillarNum}.`,
                    `அடுத்த தூண் ${pillarNum}-க்கு ${rounded} மீட்டர் தூரம்.`
                );
            }
        },

        testVoiceAndVibration: function () {
            const wasOff = !enabled;
            if (wasOff) this.setEnabled(true);
            playTone('save');
            vibrate([100, 50, 140]);
            speak(
                'Voice guidance and vibration active. Ready for field pillar survey.',
                'குரல் வழிகாட்டுதல் மற்றும் அதிர்வு தயாராக உள்ளது. தூண் அளவீட்டை தொடங்கலாம்.'
            );
        }
    };

    window.VoiceGuidance = VoiceGuidance;

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', updateToggleUI);
    } else {
        updateToggleUI();
    }
})();
