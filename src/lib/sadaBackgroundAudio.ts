import { Capacitor, registerPlugin } from '@capacitor/core';

interface 
  start(options: { microphone: boolean }): Promise<void>;
  stop(): Promise<void>;
}

const backgroundAudio = registerPlugin<'');

export async function setBackgroundRoomAudioActive(
  active: boolean,
  microphone = false
): Promise<void> {
  if (Capacitor.getPlatform() !== 'android') return;
  if (active) {
    await backgroundAudio.start({ microphone });
  } else {
    await backgroundAudio.stop();
  }
}
