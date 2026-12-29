// Small helpers shared by the widget types.

export const make = (tag, className, textContent) => {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (textContent !== undefined) el.textContent = textContent;
  return el;
};

export const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Calls fn with the box's size whenever it changes. Returns a function that stops.
export function watchSize(el, fn) {
  const observer = new ResizeObserver(() => fn(el.clientWidth, el.clientHeight));
  observer.observe(el);
  return () => observer.disconnect();
}

// Steps a text's font size down from max until it fits its box (or reaches min). A little
// overhang is allowed for tall letters and accents.
export function fitText(el, max, min) {
  for (let size = max; size >= min; size = Math.floor(size * 0.92)) {
    el.style.fontSize = `${size}px`;
    const slack = Math.ceil(size * 0.15);
    if (el.scrollHeight <= el.clientHeight + slack && el.scrollWidth <= el.clientWidth + 1) return size;
  }
  el.style.fontSize = `${min}px`;
  return min;
}
