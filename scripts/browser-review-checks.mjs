// 生产构建的交互验证。模拟上游只监听本机，用它检验失败、取消和旧结果失效，绝不发送到真实服务。
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";

export async function localReviewProvider() {
  const state={mode:"ok",blind:0,checked:0,cancelled:0,unexpected:0};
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
      if(state.mode==="hold"){
        res.on("close",()=>{state.cancelled++;});
        return;
      }
      const rows=blind ? data.map(({number,title})=>({
        number,state:"solved",method:"代入计算",basis:"按题目给出的运算求值",
        solution:"独立计算得到 "+(title.includes("3+3")?"6":"5"),answers:[title.includes("3+3")?"6":"5"],level:"basic",
      })) : data.questions.map(({number})=>({number,check:"对照后请教师确认",concerns:[],repeat:null}));
      const content=state.mode==="invalid"?"{}":rows.map(row=>JSON.stringify(row)).join("\n");
      res.writeHead(200,{"content-type":"text/event-stream"});
      res.end("data: "+JSON.stringify({choices:[{delta:{content}}]})+"\n\ndata: [DONE]\n\n");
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
  must((await page.evaluate("return setValue('#requirement-input',"+JSON.stringify(requirement)+");")).ok,"填写自拟需求");
  if(await page.evaluate("return byTestId('plan-first').checked")) await tap("[data-testid=plan-first]");
  await tap("[data-testid=generate-start]");
  await wait("!!byTestId('paper-review') && !!byTestId('save-draft')","生成后显示审题栏");
  must(await page.evaluate("return !byTestId('review-online')"),"离线模式显示付费入口");
  await tap(panel);
  for(const width of [320,390,desktop.width]){
    await page.viewport(width===desktop.width ? desktop : {...mobile,width});
    const fits=await page.evaluate(`
      const box=byTestId("paper-review"), checks=byTestId("preview-checks");
      return document.documentElement.scrollWidth <= innerWidth && box.scrollWidth<=box.clientWidth+1 &&
        checks.nextElementSibling.clientHeight >= 130 && box.querySelectorAll("[data-testid^=difficulty-jump-]").length===5;
    `);
    must(fits,"审题清单挤占预览或横向溢出 "+width);
  }
  await tap("[data-testid=difficulty-jump-q_fill]");
  await wait("document.activeElement?.dataset.reviewItem==='q_fill'","定位到第三题");
  must(await page.evaluate("return clickButtonByText('^学生视角$')"),"切换学生视角");
  await wait("!byTestId('paper-review') && !byTestId('review-index') && !document.querySelector('[data-testid^=review-evidence-]')",
    "学生视角不显示审题内容");
  must(await page.evaluate("return clickButtonByText('^教师视角$')"),"回到教师视角");
  await tap("[data-testid=preview-regenerate-q_single]");
  await wait("byTestId('review-evidence-q_single')?.textContent.includes('代入')","换题后按新题解法重新验算");
  must(state.blind===0 && state.checked===0,"离线审题发生外呼");

  const title="运算练习";
  const schema={
    meta:{version:1,kind:"quiz",title,totalScore:4,objectives:[{id:"kp_add",name:"加法"}],
      reviewPlan:[{itemId:"private_key",spec:{type:"fill",number:1,section:1,score:2,difficulty:"advanced",
        knowledgePoint:"kp_add",action:"解题目标"}}]},
    items:[{type:"section",id:"sec",title:"填空题"},
      ...["private_key","second"].map((id,i)=>({id,type:"fill",score:2,title:i?"1+4=____":"2+3=____",required:true,
        knowledgePoint:"kp_add",bloom:"apply",answer:["5"],fillModes:["decimal"],explanation:"教师专用说明"}))],
  };
  const created=await request("POST","/api/forms",{cookie,json:{kind:"quiz",title,schema}});
  must(created.status===201,"无法创建审题用表单 "+created.status);
  const settings=async mode=>{
    const response=await request("POST","/api/settings/llm",{cookie,json:{
      mode,model:"deepseek-chat",baseUrl:provider.baseUrl,apiKey:mode==="live"?randomUUID():"",
    }});
    must(response.status===200 && response.json.mode===mode,"切换本机测试端点失败");
  };
  await settings("live");
  try {
    await page.goto(webBase+"/forms/"+created.json.form.id+"/edit");
    await wait("!!byTestId('review-online')","显示本机模拟审题按钮");
    await tap(panel);
    await tap("[data-testid=review-online]");
    const evidence="byTestId('review-evidence-private_key')";
    await wait(evidence+"?.textContent.includes('独立计算得到 5')","独立解答呈现");
    must(state.blind===1 && state.checked===1,"审题没有先解后核");
    await tap("[data-testid=difficulty-jump-private_key]");
    await tap("[data-testid=review-evidence-private_key] summary");
    await wait(evidence+".open","展开本题审题依据");
    shots.push(await page.screenshot("detail-review-desktop.png","[data-testid=review-evidence-private_key]"));
    await page.viewport(mobile);
    await page.evaluate(evidence+".scrollIntoView({block:'center'});");
    must(await page.evaluate("return document.documentElement.scrollWidth<=innerWidth"),"手机审题溢出");
    shots.push(await page.screenshot("detail-review-phone.png","[data-testid=review-evidence-private_key]"));
    const edit=await page.evaluate("return setValue('[data-testid=edit-stem]','3+3=____');");
    must(edit.ok,"不能修改题干");
    await wait("!"+evidence+".textContent.includes('独立计算得到 5') && !byTestId('paper-review').textContent.includes('已在线复核')",
      "改题后撤下旧结论");
    const one="[data-testid=review-one-private_key]";
    await tap(one);
    await wait(evidence+".textContent.includes('独立计算得到 6') && byTestId('paper-review').textContent.includes('已在线复核 1 题')",
      "只审修改过的题");
    await wait("document.body.innerText.includes('判分不一致')","改题后发现与旧答案不一致");
    state.mode="hold";
    await tap(one);
    await waitFor(()=>state.blind===3,"收到可取消的请求");
    await tap("[data-testid=review-cancel]");
    await waitFor(()=>state.cancelled===1,"服务端中止上游请求");
    must(await page.evaluate("return "+evidence+".textContent.includes('独立计算得到 6')"),"取消不应清空上次结果");
    state.mode="invalid";
    await tap(one);
    await wait("byTestId('review-notice')?.textContent.includes('未完成')","无效回复提示人工复核");
    must(state.unexpected===0 && state.checked===2,"无效或已取消的调用不应进行核对");
    const stored=await request("GET","/api/forms/"+created.json.form.id,{cookie});
    must(stored.json.version.n===1 && stored.json.schema.items[1].title==="2+3=____","审题不得改写草稿");
    await page.viewport(desktop);
    return {independent:true,rechecked:true,studentHidden:true,cancellation:true,readOnly:true,provider:"loopback"};
  } finally {
    await settings("mock");
  }
}
