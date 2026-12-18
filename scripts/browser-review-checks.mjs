// 生产构建的交互验证。模拟上游只监听本机，用它检验失败、取消和旧结果失效，绝不发送到真实服务。
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";

export async function localReviewProvider() {
  const state={mode:"ok",blind:0,checked:0,held:0,cancelled:0,unexpected:0,reportUsage:true,history:[]};
  const server=createServer(async(req,res)=>{
    try {
      if(req.url!=="/v1/chat/completions") throw new Error("unexpected path");
      let body="";
      for await (const part of req) body+=part;
      const user=JSON.parse(body).messages[1].content;
      const data=JSON.parse(user.split("\n")[1]);
      const blind=Array.isArray(data);
      if(!user.startsWith("<<<QUESTIONS\n")) throw new Error("unexpected operation");
      if(blind && /教师专用|private_key|解题目标|advanced|rubric|explanation|answer/u.test(user)) throw new Error("blind input");
      if(!blind && !user.includes("教师专用")) throw new Error("missing comparison");
      if(blind) state.blind++;
      else state.checked++;
      const tasks=blind?data:data.questions;
      state.history.push({kind:blind?"blind":"check",titles:tasks.map(task=>task.title)});
      if(state.mode==="hold"){
        state.held++;
        res.on("close",()=>{state.cancelled++;});
        return;
      }
      if(state.mode==="fail"){
        res.writeHead(503,{"content-type":"application/json"});
        res.end(JSON.stringify({error:{message:"loopback upstream failure"}}));
        return;
      }
      const rows=blind ? data.map(({number,title,type})=>{
        const short=type==="short";
        const answer=short?"要点完整":title.includes("3+3")?"6":title.includes("2+3")?"5":title.includes("7×8")?"56":"5";
        return {number,state:"solved",method:short?"完整作答":"代入计算",basis:"按题目给出的条件作答",
          solution:short?"独立完成全部小问，结论完整。":"独立计算得到 "+answer,answers:[answer],level:"basic"};
      }) : data.questions.map(({number})=>({number,check:"对照后请教师确认",concerns:[],repeat:null}));
      const content=state.mode==="invalid"?"{}":rows.map(row=>JSON.stringify(row)).join("\n");
      res.writeHead(200,{"content-type":"text/event-stream"});
      res.end("data: "+JSON.stringify({choices:[{delta:{content}}],
        ...(state.reportUsage&&state.mode==="ok"?{usage:blind?{prompt_tokens:12,completion_tokens:4}:{prompt_tokens:8,completion_tokens:2}}:{}),
      })+"\n\ndata: [DONE]\n\n");
    } catch {
      state.unexpected++;
      res.writeHead(400).end();
    }
  });
  await new Promise((resolve,reject)=>server.once("error",reject).listen(0,"127.0.0.1",resolve));
  return {state,baseUrl:"http://127.0.0.1:"+server.address().port+"/v1",close(){
    server.close();
    server.closeAllConnections();
  }};
}

export async function checkReviewPanel({
  page,provider,webBase,request,cookie,desktop,mobile,must,waitFor,shots,requirement,
}) {
  const tap=async selector=>{
    const result=await page.tap(selector);
    must(result.ok,"无法点击 "+selector+" "+(result.reason??""));
  };
  const wait=async (expression,label)=>{
    try {
      await waitFor(()=>page.evaluate("return "+expression),label,8000);
    } catch(error) {
      await page.screenshot("review-failed.png");
      throw error;
    }
  };
  const panel="[data-testid=paper-review] summary";
  const state=provider.state;
  await page.goto(webBase+"/");
  await wait("!!byTestId('plan-first') && !byTestId('plan-card') && bySelector('#requirement-input').value===''", "生成页可用");
  const openPanel=async()=>{
    if(!await page.evaluate("return byTestId('paper-review')?.querySelector('details')?.open===true")) await tap(panel);
    await wait("byTestId('paper-review')?.querySelector('details')?.open===true","展开审题栏");
  };
  const selectItem=async id=>{
    await tap("[data-testid=edit-item-"+id+"]");
    await wait("byTestId('edit-item-"+id+"')?.getAttribute('aria-current')==='true'","选择题目 "+id);
  };
  const openEvidence=async id=>{
    await wait("!!byTestId('review-evidence-"+id+"')","显示审题依据 "+id);
    if(!await page.evaluate("return byTestId('review-evidence-"+id+"').open===true"))
      await tap("[data-testid=review-evidence-"+id+"] summary");
    await wait("byTestId('review-evidence-"+id+"').open===true","展开审题依据 "+id);
  };
  const reviewText=async()=>await page.evaluate("return byTestId('paper-review')?.innerText ?? ''");
  const only=(from,title,count=2)=>{
    const rows=state.history.slice(from);
    return rows.length===count && rows.filter(row=>row.kind==="blind").length===1 &&
      rows.filter(row=>row.kind==="check").length===count-1 &&
      rows.every(row=>row.titles.length===1&&row.titles[0]===title);
  };
  must((await page.evaluate("return setValue('#requirement-input',"+JSON.stringify(requirement)+");")).ok,"填写自拟需求");
  if(await page.evaluate("return byTestId('plan-first').checked")) await tap("[data-testid=plan-first]");
  await tap("[data-testid=generate-start]");
  await wait("!!byTestId('paper-review') && !!byTestId('save-draft')","生成后显示审题栏");
  must(await page.evaluate("return !byTestId('review-online') && !byTestId('review-risk') && !byTestId('review-estimate')"),
    "离线模式显示付费入口或用量");
  await tap(panel);
  for(const width of [320,390,desktop.width]){
    await page.viewport(width===desktop.width ? desktop : {...mobile,width});
    const fits=await page.evaluate(`
      const box=byTestId("paper-review"), checks=byTestId("preview-checks");
      return document.documentElement.scrollWidth <= innerWidth && box.scrollWidth<=box.clientWidth+1 &&
        checks.nextElementSibling.clientHeight >= 130 && box.querySelectorAll("[data-testid^=difficulty-jump-]").length===5 &&
        !byTestId("review-risk") && !byTestId("review-estimate");
    `);
    must(fits,"审题清单挤占预览或横向溢出 "+width);
  }
  await tap("[data-testid=difficulty-jump-q_fill]");
  await wait("document.activeElement?.dataset.reviewItem==='q_fill'","定位到第三题");
  must(await page.evaluate("return clickButtonByText('^学生视角$')"),"切换学生视角");
  await wait("!byTestId('paper-review') && !byTestId('review-index') && !byTestId('review-online') && !byTestId('review-risk') && !byTestId('review-estimate') && !document.querySelector('[data-testid^=review-evidence-]') && !/独立审题|仅审风险题|实际调用/u.test(document.body.innerText)",
    "学生视角不显示审题内容");
  must(await page.evaluate("return clickButtonByText('^教师视角$')"),"回到教师视角");
  await wait("!!byTestId('paper-review') && !byTestId('review-online') && !byTestId('review-risk')","教师视角恢复本地审题栏");
  await tap("[data-testid=preview-regenerate-q_single]");
  await wait("byTestId('review-evidence-q_single')?.textContent.includes('代入')","换题后按新题解法重新验算");
  must(state.blind===0 && state.checked===0,"离线审题发生外呼");

  const title="运算练习", firstTitle="2+3=____", secondTitle="7×8=____", thirdTitle="写出完整推理过程。";
  const questions=[
    {id:"private_key",type:"fill",score:2,title:firstTitle,required:true,knowledgePoint:"kp_add",
      bloom:"apply",answer:["5"],fillModes:["decimal"],explanation:"教师专用说明"},
    {id:"second",type:"fill",score:2,title:secondTitle,required:true,knowledgePoint:"kp_add",
      bloom:"apply",answer:["56"],fillModes:["decimal"],explanation:"教师专用说明"},
    {id:"third",type:"short",score:2,title:thirdTitle,required:true,maxLength:200,
      knowledgePoint:"kp_add",bloom:"analyze",explanation:"教师专用说明"},
  ];
  const firstTarget={difficulty:"advanced",action:"解题目标"};
  const schema={
    meta:{version:1,kind:"quiz",title,totalScore:6,objectives:[{id:"kp_add",name:"计算"}],
      reviewPlan:[{itemId:"private_key",spec:{type:"fill",number:1,section:1,score:2,
        knowledgePoint:"kp_add",...firstTarget}}]},
    items:[{type:"section",id:"sec",title:"计算题"},...questions],
  };
  const created=await request("POST","/api/forms",{cookie,json:{kind:"quiz",title,schema}});
  must(created.status===201,"无法创建审题用表单 "+created.status);
  const tasks=[{number:1,item:questions[0],target:firstTarget},{number:2,item:questions[1]},{number:3,item:questions[2]}];
  const local=await request("POST","/api/items/review",{cookie,json:{kind:"quiz",mode:"local",tasks}});
  must(local.status===200&&local.json.mode==="local"&&local.json.calls===0,"本地审题检查不可用 "+local.text);
  const localFirst=local.json.rows.find(row=>row.itemId==="private_key");
  const localSecond=local.json.rows.find(row=>row.itemId==="second");
  const localThird=local.json.rows.find(row=>row.itemId==="third");
  must(localFirst?.target==="advanced"&&localFirst.level==="basic"&&
    localFirst.findings.some(finding=>finding.kind==="difficulty"),"首题应保留目标冲突风险");
  must(localSecond?.target===null&&localSecond.level==="basic"&&localSecond.findings.length===0,
    "第二题本地应有独立运算且无关联 "+JSON.stringify(localSecond));
  must(localThird?.level===null&&localThird.findings.length===0,"第三题本地应待判断");
  must(!local.json.rows.some(row=>row.findings.some(finding=>
    finding.kind==="repeat"||/第\s*\d+\s*题/u.test(finding.evidence))),"local 检查仍把题目判为关联");
  const published=await request("POST","/api/forms/"+created.json.form.id+"/publish",
    {cookie,json:{versionId:created.json.version.id}});
  must(published.status===200&&typeof published.json.slug==="string","无法发布学生隔离用表单");
  const settings=async mode=>{
    const response=await request("POST","/api/settings/llm",{cookie,json:{
      mode,model:"deepseek-chat",baseUrl:provider.baseUrl,apiKey:mode==="live"?randomUUID():"",
    }});
    must(response.status===200 && response.json.mode===mode,"切换本机测试端点失败");
  };
  await settings("live");
  try {
    await page.goto(webBase+"/forms/"+created.json.form.id+"/edit");
    await wait("!!byTestId('review-online') && byTestId('review-risk')?.textContent.includes('仅审风险题（2 题）')",
      "显示整卷与初始风险审题入口");
    await wait("byTestId('review-estimate')?.textContent.includes('实际调用 0 次。用量：暂无。')","初始用量从零显示");
    await selectItem("private_key");
    await openEvidence("private_key");
    await tap("[data-testid=review-one-private_key]");
    await wait("byTestId('review-evidence-private_key').textContent.includes('独立计算得到 5') && byTestId('paper-review').textContent.includes('已在线复核 1 题') && byTestId('review-estimate').textContent.includes('实际调用 2 次。用量：输入 20 / 输出 6 tokens')",
      "单题独立解答并报告首次用量");
    must(only(0,firstTitle,2),"单题审题发送了多余题目");

    await openPanel();
    await wait("byTestId('review-risk')?.textContent.includes('仅审风险题（1 题）')","已完成风险题不重复计数");
    let mark=state.history.length;
    await tap("[data-testid=review-risk]");
    await wait("byTestId('paper-review').textContent.includes('已在线复核 2 题') && !byTestId('review-risk')","风险题完成后撤下入口");
    must(only(mark,thirdTitle,2),"风险审题重复提交了已完成风险题");

    await openPanel();
    mark=state.history.length;
    await tap("[data-testid=review-online]");
    await wait("byTestId('paper-review').textContent.includes('已在线复核 3 题') && byTestId('review-estimate').textContent.includes('实际调用 6 次。用量：输入 60 / 输出 18 tokens。')",
      "整卷审题累计已报告用量");
    must(state.history.slice(mark).length===2&&state.history[mark].titles.length===3&&state.history[mark+1].titles.length===3,"整卷审题未批送全部三题");

    const edit=await page.evaluate("return setValue('[data-testid=edit-stem]','3+3=____');");
    must(edit.ok,"不能修改审题测试题干");
    await wait("!byTestId('review-evidence-private_key').textContent.includes('独立计算得到 5') && byTestId('review-evidence-private_key').textContent.includes('3 + 3 = 6') && byTestId('paper-review').textContent.includes('已在线复核 2 题') && byTestId('review-risk')?.textContent.includes('仅审风险题（1 题）')",
      "改一题仅失效该题并保留无关联题");
    await selectItem("second");
    await openEvidence("second");
    await wait("byTestId('review-evidence-second').textContent.includes('独立计算得到 56') && byTestId('review-estimate').textContent.includes('实际调用 6 次。用量：输入 60 / 输出 18 tokens。')",
      "无关联第二题保留在线结果与统计");
    await openPanel();
    must((await reviewText()).includes("已在线复核 2 题"),"改题后在线复核计数错误");
    await page.evaluate("byTestId('paper-review').scrollIntoView({block:'start'});");
    shots.push(await page.screenshot("detail-review-desktop.png","[data-testid=paper-review]"));

    for(const width of [320,390]){
      await page.viewport({...mobile,width});
      must(await page.evaluate(`
        const box=byTestId("paper-review"), risk=byTestId("review-risk"), estimate=byTestId("review-estimate");
        const rect=risk?.getBoundingClientRect(), text=estimate?.getBoundingClientRect();
        return document.documentElement.scrollWidth<=innerWidth && box.scrollWidth<=box.clientWidth+1 &&
          risk!==null && rect.width>0 && rect.height>=40 && rect.left>=0 && rect.right<=innerWidth+0.5 &&
          estimate!==null && text.right<=innerWidth+0.5;
      `),"手机风险入口或累计用量溢出 "+width);
    }
    state.reportUsage=false;
    mark=state.history.length;
    await tap("[data-testid=review-risk]");
    await waitFor(()=>state.history.length===mark+2,"手机风险审题只收到两请求",8000);
    await wait("byTestId('paper-review').textContent.includes('已在线复核 3 题') && byTestId('review-estimate').textContent.includes('实际调用 8 次。已报告用量：输入 60 / 输出 18 tokens，部分调用未报告。') && !byTestId('review-risk') && document.documentElement.scrollWidth<=innerWidth && byTestId('review-estimate').getBoundingClientRect().right<=innerWidth+0.5",
      "改一题风险审题只发该题并累计缺报用量");
    must(only(mark,"3+3=____",2),"改一题风险审题发送了多余题目");
    await selectItem("private_key");
    await openEvidence("private_key");
    await wait("byTestId('review-evidence-private_key').textContent.includes('独立计算得到 6') && document.documentElement.scrollWidth<=innerWidth && byTestId('review-evidence-private_key').scrollWidth<=byTestId('review-evidence-private_key').clientWidth+1",
      "改题风险补审更新结果且手机不溢出");
    shots.push(await page.screenshot("detail-review-phone.png","[data-testid=review-evidence-private_key]"));
    await page.viewport(desktop);

    state.mode="hold";
    mark=state.history.length;
    await tap("[data-testid=review-one-private_key]");
    await waitFor(()=>state.held===1,"收到可取消的单题请求",8000);
    await wait("!!byTestId('review-cancel') && !byTestId('review-online') && !byTestId('review-risk')","单题审题中可取消");
    await tap("[data-testid=review-cancel]");
    await waitFor(()=>state.cancelled===1,"服务端中止上游请求",8000);
    await wait("byTestId('review-notice')?.textContent.includes('保留上次结果') && byTestId('review-evidence-private_key').textContent.includes('独立计算得到 6') && byTestId('review-estimate')?.textContent.includes('实际调用 8 次')",
      "取消保留上次结果与统计");
    must(state.history.length===mark+1&&state.history[mark].kind==="blind"&&state.history[mark].titles[0]==="3+3=____","取消路径发送了后续请求");
    state.mode="ok";

    state.mode="invalid";
    await selectItem("second");
    await openEvidence("second");
    mark=state.history.length;
    await tap("[data-testid=review-one-second]");
    await wait("byTestId('review-evidence-second').textContent.includes('在线复核未完成') && byTestId('review-evidence-second').textContent.includes('可重试') && byTestId('review-notice')?.textContent.includes('未完成') && byTestId('review-estimate').textContent.includes('实际调用 9 次') && byTestId('review-risk')?.textContent.includes('仅审风险题（1 题）')",
      "无效回复提示未完成与可重试");
    must(only(mark,secondTitle,1),"无效回复不应继续核对");

    state.mode="ok"; state.reportUsage=true;
    await openPanel();
    mark=state.history.length;
    await tap("[data-testid=review-risk]");
    await wait("byTestId('review-evidence-second').textContent.includes('独立计算得到 56') && !byTestId('review-evidence-second').textContent.includes('未完成') && !byTestId('review-notice') && byTestId('review-estimate').textContent.includes('实际调用 11 次。已报告用量：输入 80 / 输出 24 tokens，部分调用未报告。') && !byTestId('review-risk')",
      "无效回复后风险重试恢复并保留缺报");
    must(only(mark,secondTitle,2),"异常重试发送了已完成题");

    await selectItem("third");
    await openEvidence("third");
    state.mode="fail"; state.reportUsage=false;
    mark=state.history.length;
    await tap("[data-testid=review-one-third]");
    await wait("byTestId('review-evidence-third').textContent.includes('在线复核未完成') && byTestId('review-notice')?.textContent.includes('未完成') && byTestId('review-estimate').textContent.includes('实际调用 12 次') && byTestId('review-risk')?.textContent.includes('仅审风险题（1 题）')",
      "上游异常提示未完成并可重试");
    must(only(mark,thirdTitle,1),"上游异常不应进行核对");

    state.mode="ok"; state.reportUsage=true;
    await openPanel();
    mark=state.history.length;
    await tap("[data-testid=review-risk]");
    await wait("byTestId('review-evidence-third').textContent.includes('独立完成全部小问') && !byTestId('review-evidence-third').textContent.includes('未完成') && !byTestId('review-notice') && byTestId('review-estimate').textContent.includes('实际调用 14 次。已报告用量：输入 100 / 输出 30 tokens，部分调用未报告。') && !byTestId('review-risk')",
      "上游异常重试恢复并保留累计缺报");
    must(only(mark,thirdTitle,2),"上游异常重试发送了多余题目");

    must(state.unexpected===0&&state.cancelled===1,"模拟上游收到异常请求或未中止");
    const stored=await request("GET","/api/forms/"+created.json.form.id,{cookie});
    must(stored.json.version.n===1&&stored.json.schema.items[1].title===firstTitle,"审题不得改写草稿");
    const publicView=await request("GET","/f/"+published.json.slug);
    must(publicView.status===200&&!/独立计算得到|已在线复核|实际调用|仅审风险题|教师专用说明|reviewPlan/u.test(publicView.text),
      "学生接口泄漏审题或教师数据");
    await page.viewport(mobile);
    await page.goto(webBase+"/f/"+published.json.slug);
    await wait("!!byTestId('fill-submit')","打开学生作答页");
    const studentDom=await page.evaluate(`
      const ids=["paper-review","review-index","review-online","review-risk","review-sample","review-estimate"].filter(id=>byTestId(id)!==null);
      const words=[...new Set(document.body.innerText.match(/独立审题|独立计算得到|实际调用|仅审风险题|重点抽审|教师专用说明/gu)??[])];
      return {ids,evidence:document.querySelector('[data-testid^=review-evidence-]')!==null,words};
    `);
    must(!studentDom.ids.length&&!studentDom.evidence&&!studentDom.words.length,
      "学生页出现审题状态或用量 "+JSON.stringify(studentDom));
    await page.viewport(desktop);
    const sampleSchema={meta:{...schema.meta,totalScore:12,reviewPlan:[]},items:[schema.items[0],
      ...Array.from({length:6},(_,i)=>({...questions[2],id:"sample_"+i,title:"说明理由并写出过程 "+i}))]};
    const sample=await request("POST","/api/forms",{cookie,json:{kind:"quiz",title,schema:sampleSchema}});
    must(sample.status===201,"无法建立抽审样例");
    await page.goto(webBase+"/forms/"+sample.json.form.id+"/edit");
    await wait("!!byTestId('review-sample')","显示抽审入口");
    await openPanel();
    mark=state.history.length;
    await tap("[data-testid=review-sample]");
    await wait("byTestId('paper-review').textContent.includes('已在线复核 4 题') && byTestId('review-risk')?.textContent.includes('2 题') && !byTestId('review-sample')","六题抽审四题，保留两题待审");
    must(state.history.length===mark+2 && state.history.slice(mark).every(entry=>entry.titles.length===4),"抽审超出一批");
    return {independent:true,rechecked:true,studentHidden:true,cancellation:true,readOnly:true,provider:"loopback"};
  } finally {
    await settings("mock");
  }
}
