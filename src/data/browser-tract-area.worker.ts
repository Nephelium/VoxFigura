import { runArticulationModel } from './browser-articulation-inference';
import { browserSession } from './browser-onnx';

export type AreaRequest = { prepare: true } | { namesJson: string; inputsJson: string };

self.onmessage = async ({ data }: MessageEvent<AreaRequest & { id: number }>) => {
  try {
    let result = '';
    if ('prepare' in data) await browserSession('Tract2Area-Proxy');
    else result = await runArticulationModel('Tract2Area-Proxy', data.namesJson, data.inputsJson);
    self.postMessage({ id: data.id, result });
  } catch (error) {
    self.postMessage({ id: data.id, error: String(error) });
  }
};
