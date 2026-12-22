// Source-linked candidates only. They never authorize an action or silently bind a channel.
// Literal interface states are assertions. Memos about an unresolved rule are
// retained as source-linked questions, including on a short first line.
const decision=s=>s.replace(/[“「『"‘][^”」』"’]{1,60}[”」』"’]/gu,'')
  .replace(/(?:状态|文案|标签)(?:为|是|显示|设为)?待确认(?:状态)?/gu,'');
const pending=s=>/(?:待(?:确认|确定|明确|澄清|沟通|商议|补充|定夺|定)|尚未(?:定义|确定|明确)|尚不明确|不确定|未明确|未约定|未规定|没有约定|视情况而定|有待商榷|[?？]|(?:^|\b)(?:tbd|tbc)(?:\b|$))/iu.test(decision(s));

export function outline(text) {
  const criteria=[],questions=[];
  const lines=text.split(/\r\n?|\n/u);
  const first=lines.findIndex(line=>line.trim());
  let title,notes=false,auxiliary=false;
  for (const [index,raw] of lines.entries()) {
    const original=raw.trim();
    // Treat figure explanations, UI examples and layout coordinates as
    // evidence for a human reviewer, not independent acceptance criteria.
    // Keep the full source and its line numbers in the sealed packet.
    const heading=original.replace(/^#{1,6}\s*/u,'').replace(/^[【[]\s*|\s*[】\]]\s*[:：]?$|[:：]$/gu,'').trim();
    if(/^(?:配图说明(?:（辅助核对）)?|截图说明|图片说明|图示说明|示例数据|截图示例|示例值|图文差异|图文冲突|页面布局|画布核对|截图中的示例数据)$/u.test(heading)){
      auxiliary=true;continue;
    }
    if(/^(?:需求正文|原型正文|文档正文|原型标注原文|需求说明|需求内容|功能说明|业务规则|验收条件|验收标准|测试范围|提测补充说明|新增需求|补充需求|原文)$/u.test(heading)){
      auxiliary=false;notes=false;continue;
    }
    if(auxiliary)continue;
    if (index===first && original.length<80 && !pending(original) && !/[。！？:：]|^\d+[.、)]|新增|必须|应当|需[要在]|默认|支持|显示|状态为|^Given /iu.test(original)) {
      title=original;
      continue;
    }
    if (/^(?:示例|附录|背景|需求背景|历史版本|本轮不测|范围外|技术方案)\s*[:：]?$/u.test(original)) notes=true;
    if (/^(?:需求说明|需求内容|本期|功能说明|验收|测试范围|AC\b)/iu.test(original)) notes=false;
    if (notes || !original || /^(?:需求背景|背景|参考资料|示例|需求说明|注释|技术方案|目录)\s*[:：]\s*$/u.test(original) ||
        /^(?:需求背景|背景|示例|技术方案)\s*[:：]/u.test(original)) continue;
    const line=original.replace(/^(?:[-*+]\s+|[（(]?\d{1,4}[)）.、]\s*)/u,'').trim();
    // Preserve the source line number. A question does not consume the other
    // independently stated requirements on that line or stop the scan.
    const entries=pending(line)?line.match(/(?:[^。！？?；;“「『"‘]|[“「『"‘][^”」』"’]{0,1000}[”」』"’]|[“「『"‘])+[。！？?；;]?/gu)||[line]:[line];
    for (const part of entries) {
      const entry=part.trim();
      if(!entry)continue;
      if (pending(entry)) {
        if(questions.length<100) questions.push({line:index+1,text:entry.slice(0,2000)});
        continue;
      }
      if (entry.length<4 || /^(?:字段说明|变更点|需求说明|验收条件|前置条件|规则说明)\s*[:：]?$/u.test(entry)) continue;
      // A breadcrumb such as "订单列表-预约详情" locates a page only.
      if (entry===original && /^[^。！？:：]{1,50}(?:[-–—>／/]|→)\s*[^。！？:：]{1,30}(?:详情|弹窗|列表|页面|设置|按钮|管理|导出)$/u.test(entry) &&
          !/应当|必须|不可|禁止|新增|显示|隐藏|支持|点击|默认|跳转|允许|选择|进入|打开/u.test(entry)) continue;
      const matched=entry.match(/^([^:：]{1,60})[:：]\s*(.+)$/u);
      const kind=/导出|列表表头/u.test(entry)?'导出':/详情|弹窗|按钮/u.test(entry)?'页面':
        /历史|存量|清洗/u.test(entry)?'历史数据':/枚举值|取值范围/u.test(entry)?'取值范围':
        /默认/u.test(entry)?'默认值':matched?'条件与结果':/应当|必须|禁止|新增|验证|显示|状态为|不可|支持|当.+时|^Given |^When |^Then /iu.test(entry) ||
          original!==entry?'验收候选':null;
      if (kind && criteria.length<100) criteria.push({line:index+1,kind,text:entry.slice(0,8000)});
    }
    if(criteria.length>=100 && questions.length>=100)break;
  }
  const reviewHints=criteria.filter(i=>i.kind==='条件与结果').length>1?
    ['设计时核对条件是否互斥、重叠优先级和未命中规则。已明确的结果直接列入用例。']:[];
  return {title,criteria,questions,reviewHints,lines:lines.length,reviewRequired:true};
}
