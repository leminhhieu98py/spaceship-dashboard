"use client";

export function downloadFile(body: string, filename: string, type: string) {
  const url = URL.createObjectURL(new Blob([body], { type }));
  saveUrl(url, filename);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function saveUrl(url: string, filename: string) {
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
}

const paintAttributes = ["fill", "stroke", "stop-color", "color"] as const;

/** Rasterises the first chart SVG inside `container` to PNG. CSS variables are resolved so the image matches the screen. */
export async function downloadChartPng(container: HTMLElement, filename: string) {
  const source = container.querySelector<SVGSVGElement>("svg.recharts-surface");
  if (!source) return false;
  const clone = source.cloneNode(true) as SVGSVGElement;
  const originals = [source, ...source.querySelectorAll("*")];
  const copies = [clone, ...clone.querySelectorAll("*")];
  originals.forEach((element, index) => {
    const style = getComputedStyle(element);
    for (const name of paintAttributes) {
      const value = style.getPropertyValue(name);
      if (value && value !== "none") copies[index].setAttribute(name, value);
    }
    copies[index].setAttribute("font-family", style.fontFamily);
  });
  const { width, height } = source.getBoundingClientRect();
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("width", String(width));
  clone.setAttribute("height", String(height));
  const image = new Image();
  image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(new XMLSerializer().serializeToString(clone));
  await image.decode();
  const scale = 2;
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(height * scale);
  const context = canvas.getContext("2d");
  if (!context) return false;
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.scale(scale, scale);
  context.drawImage(image, 0, 0, width, height);
  saveUrl(canvas.toDataURL("image/png"), filename);
  return true;
}
