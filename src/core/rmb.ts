export const financialDigits = '零壹贰叁肆伍陆柒捌玖';
export const placeUnits = ['','拾','佰','仟'];
export const rmbLimitMessage = '金额超出大写范围';
export function isRmbAmount(label:string) {
  return /人民币|CNY|RMB|[（(]元[）)]/i.test(label) && !/美元|港元|欧元|日元|澳元|加元/.test(label);
}
function groupText(group:number) {
  let text='',pendingZero=false;
  for(let power=3; power>=0; power--) {
    const digit=Math.floor(group / 10**power)%10;
    if(!digit) {if(text) pendingZero=true; continue;}
    if(pendingZero) text+='零';
    text+=financialDigits[digit]+placeUnits[power];
    pendingZero=false;
  }
  return text;
}
export function roundMoney(amount:number) {
  // Decimal shifting keeps a half-cent such as 10.075 from becoming 1007.4999999999999.
  const [coefficient,power='0']=String(Math.abs(amount)).split('e');
  return Math.sign(amount)*Math.round(Number(coefficient+'e'+(Number(power)+2)))/100;
}
export function rmbUpper(amount:number):string {
  const cents=Math.round(Math.abs(roundMoney(amount))*100);
  if(!Number.isSafeInteger(cents)||cents>=1e14) return rmbLimitMessage;
  const yuan=Math.floor(cents/100);
  const groups=[Math.floor(yuan/1e8),Math.floor(yuan/1e4)%10000,yuan%10000];
  let integer='';
  for(let i=0;i<3;i++) {
    const n=groups[i];
    if(!n) continue;
    if(integer && (n<1000 || !groups[i-1])) integer+='零';
    integer+=groupText(n)+['亿','万',''][i];
  }
  const jiao=Math.floor(cents/10)%10, fen=cents%10;
  const fraction=(jiao?financialDigits[jiao]+'角':yuan&&fen?'零':'')+(fen?financialDigits[fen]+'分':'整');
  return '人民币'+(amount<0 && cents?'负':'')+(integer||'零')+'元'+fraction;
}
