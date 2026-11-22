declare module "*.html" {
  const contents: import("bun").HTMLBundle | string;
  export default contents;
}

declare module "../../../NOTICE" {
  const contents: string;
  export default contents;
}

declare module "*.txt" {
  const contents: string;
  export default contents;
}

declare module "*.jpg" {
  const contents: string;
  export default contents;
}

declare module "*.png" {
  const contents: string;
  export default contents;
}

declare module "*.webmanifest" {
  const contents: string;
  export default contents;
}
