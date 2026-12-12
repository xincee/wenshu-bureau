// A project heading applies only when the entire indexed body has one explicit identifier.
export function projectHeading(body:string) {
  const ids=[...body.matchAll(/项目编号/g)];
  if (ids.length!==1) return;
  const header=/(?:^|[。；;\n])\s*项目编号\s*[:：]\s*([A-Za-z0-9][A-Za-z0-9_-]{0,39})\s*[，,。；;\n]/u.exec(body);
  if (!header || !/\d/.test(header[1])) return;
  const offset=header.index+header[0].length;
  return {project:header[1],offset};
}
