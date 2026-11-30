import { browserSession, Tensor } from './browser-onnx';

interface WireTensor { shape: number[]; data: number[] }

export async function runArticulationModel(name: string, namesJson: string, inputsJson: string): Promise<string> {
  const session = await browserSession(name);
  const names = JSON.parse(namesJson) as string[];
  const wire = JSON.parse(inputsJson) as Record<string, WireTensor>;
  const feeds = Object.fromEntries(Object.entries(wire).map(([key, value]) =>
    [key, new Tensor('float32', Float32Array.from(value.data), value.shape)]));
  const outputs = await session.run(feeds, names).finally(() => {
    Object.values(feeds).forEach(tensor => tensor.dispose());
  });
  try {
    return JSON.stringify(names.map((key) => ({
      shape: outputs[key].dims,
      data: Array.from(outputs[key].data as Float32Array),
    })));
  } finally {
    Object.values(outputs).forEach((tensor) => tensor.dispose());
  }
}
