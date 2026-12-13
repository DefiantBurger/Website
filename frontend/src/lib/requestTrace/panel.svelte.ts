// Whether the footer's "How this page got here" panel is open, remembered across visits.
// Kept apart from the panel so the panel itself loads only once opened.
const STORAGE_KEY = 'requestTrace';

function readStored(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'open';
  } catch {
    return false;
  }
}

class RequestTracePanel {
  isOpen = $state(readStored());

  toggle(): void {
    this.isOpen = !this.isOpen;
    try {
      if (this.isOpen) {
        localStorage.setItem(STORAGE_KEY, 'open');
      } else {
        localStorage.removeItem(STORAGE_KEY);
      }
    } catch {
      // Not remembered; the panel still opens for this visit.
    }
  }
}

export const requestTrace = new RequestTracePanel();
