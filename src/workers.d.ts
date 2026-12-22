declare module '*?worker&inline' {
  const WorkerCtor: new () => Worker;
  export default WorkerCtor;
}
declare module '*?url' {
  const url: string;
  export default url;
}
