import * as OpenCC from "opencc-js/cn2t";

// Taiwan character forms, without the optional regional phrase rewrites.
const convert = OpenCC.Converter({ from: "cn", to: "tw" });
export const toTraditional = (text: string) => convert(text);
