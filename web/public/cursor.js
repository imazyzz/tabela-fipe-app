/**
 * Cursor do grafico: regua vertical + tooltip com os valores de todas as series
 * no mes sob o ponteiro.
 *
 * Arquivo estatico de proposito. Inline dentro do Server Component ele seria
 * serializado DUAS vezes -- uma no HTML e outra no payload RSC. Servido de
 * /cursor.js vai uma vez so e ainda fica em cache entre navegacoes.
 *
 * Nao usa framework nenhum: o grafico ja chega pronto do servidor, e isto
 * acrescenta leitura mes a mes. Sem este arquivo a pagina continua completa --
 * linhas, rotulos diretos, legenda e a tabela com todos os valores.
 *
 * Nomes de serie vem do banco: entram no DOM por textContent, nunca innerHTML.
 */
(function(){
var M=['jan','fev','mar','abr','mai','jun','jul','ago','set','out','nov','dez'];
var BRL=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'});

function ligar(fig){
  var fonte=fig.querySelector('.grafico-dados');
  var svg=fig.querySelector('.grafico-svg');
  if(!fonte||!svg) return;
  var d; try{ d=JSON.parse(fonte.textContent); }catch(e){ return; }

  var cursor=fig.querySelector('.cursor');
  var regua=fig.querySelector('.cursor-regua');
  var pontos=Array.prototype.slice.call(fig.querySelectorAll('.cursor-ponto'));
  var dica=fig.querySelector('.dica');
  var dicaMes=fig.querySelector('.dica-mes');
  var dicaLista=fig.querySelector('.dica-lista');
  var atual=-1;

  function px(t){ return d.x0+(t-d.t0)/(d.t1-d.t0)*d.w; }
  function py(v){ return d.y0+(1-(v-d.v0)/(d.v1-d.v0))*d.h; }

  // Meses em que ao menos uma série tem preço. O leitor mira numa data, não numa
  // coluna de 2px, e um veículo pode sumir da tabela por meses — sem isto a
  // régua apagaria dentro do buraco em vez de encostar no dado mais próximo.
  var temDado=[];
  for(var k=0;k<=d.t1-d.t0;k++){
    var algum=false;
    for(var q=0;q<d.series.length;q++){ if(d.series[q].v[k]!==null&&d.series[q].v[k]!==undefined){ algum=true; break; } }
    temDado.push(algum);
  }

  function encostar(t){
    var i=t-d.t0;
    if(temDado[i]) return t;
    for(var p=1;p<temDado.length;p++){
      if(temDado[i-p]) return d.t0+i-p;
      if(temDado[i+p]) return d.t0+i+p;
    }
    return t;
  }

  function esconder(){
    atual=-1;
    cursor.classList.add('oculto');
    dica.setAttribute('hidden','');
  }

  function mostrar(t,clienteY){
    t=encostar(Math.max(d.t0,Math.min(d.t1,t)));
    var ux=px(t);
    var linhas=[],topo=null;

    for(var i=0;i<d.series.length;i++){
      var v=d.series[i].v[t-d.t0];
      var p=pontos[i];
      if(v===null||v===undefined){ if(p) p.classList.add('oculto'); continue; }
      var yy=py(v);
      if(topo===null||yy<topo) topo=yy;
      if(p){ p.classList.remove('oculto'); p.setAttribute('cx',ux.toFixed(1)); p.setAttribute('cy',yy.toFixed(1)); }
      linhas.push({r:d.series[i].r,s:d.series[i].s,v:v});
    }

    if(!linhas.length){ esconder(); return; }

    if(t!==atual){
      atual=t;
      regua.setAttribute('x1',ux.toFixed(1));
      regua.setAttribute('x2',ux.toFixed(1));
      dicaMes.textContent=M[t%12]+'/'+Math.floor(t/12);
      while(dicaLista.firstChild) dicaLista.removeChild(dicaLista.firstChild);
      for(var j=0;j<linhas.length;j++){
        var li=document.createElement('li');
        li.className='dica-linha';
        li.setAttribute('data-slot',linhas[j].s);
        var chave=document.createElement('span'); chave.className='dica-chave';
        var nome=document.createElement('span'); nome.className='dica-nome';
        nome.textContent=linhas[j].r;
        var valor=document.createElement('span'); valor.className='dica-valor';
        valor.textContent=BRL.format(linhas[j].v/100);
        li.appendChild(chave); li.appendChild(nome); li.appendChild(valor);
        dicaLista.appendChild(li);
      }
    }

    cursor.classList.remove('oculto');
    dica.removeAttribute('hidden');

    var r=svg.getBoundingClientRect();
    var escala=r.width/d.vw;
    var cx=ux*escala;
    var larg=dica.offsetWidth, alt=dica.offsetHeight;

    var esq=cx+18;
    if(esq+larg>r.width-4) esq=cx-18-larg;
    if(esq<4) esq=4;
    dica.style.left=esq+'px';

    var meio=(clienteY!==undefined&&clienteY!==null)?(clienteY-r.top):(topo*escala);
    var cima=meio-alt/2;
    if(cima<4) cima=4;
    if(cima+alt>r.height-4) cima=Math.max(4,r.height-4-alt);
    dica.style.top=cima+'px';
  }

  function mesDoEvento(ev){
    var r=svg.getBoundingClientRect();
    var u=(ev.clientX-r.left)/r.width*d.vw;
    return Math.round(d.t0+(u-d.x0)/d.w*(d.t1-d.t0));
  }

  svg.addEventListener('pointermove',function(ev){ mostrar(mesDoEvento(ev),ev.clientY); });
  svg.addEventListener('pointerdown',function(ev){ mostrar(mesDoEvento(ev),ev.clientY); });
  svg.addEventListener('pointerleave',esconder);

  // Teclado mostra exatamente o que o mouse mostra.
  svg.addEventListener('focus',function(){ mostrar(atual<0?d.t1:atual,null); });
  svg.addEventListener('blur',esconder);
  // Anda n meses COM DADO na direcao dir. Passo cru de +-1 ficaria preso na
  // borda de um buraco, porque encostar() devolveria sempre o mesmo mês.
  function andar(base,dir,n){
    var t=base;
    for(var c=0;c<n;c++){
      var i=t-d.t0+dir;
      while(i>=0&&i<temDado.length&&!temDado[i]) i+=dir;
      if(i<0||i>=temDado.length) break;
      t=d.t0+i;
    }
    return t;
  }

  svg.addEventListener('keydown',function(ev){
    var base=atual<0?d.t1:atual, alvo=null;
    if(ev.key==='ArrowLeft') alvo=andar(base,-1,1);
    else if(ev.key==='ArrowRight') alvo=andar(base,1,1);
    else if(ev.key==='PageDown') alvo=andar(base,-1,12);
    else if(ev.key==='PageUp') alvo=andar(base,1,12);
    else if(ev.key==='Home') alvo=d.t0;
    else if(ev.key==='End') alvo=d.t1;
    else if(ev.key==='Escape'){ esconder(); return; }
    if(alvo===null) return;
    ev.preventDefault();
    mostrar(alvo,null);
  });

  window.addEventListener('resize',esconder);
  fig.classList.add('com-cursor');
}

var figs=document.querySelectorAll('.grafico');
for(var i=0;i<figs.length;i++) ligar(figs[i]);
})();
