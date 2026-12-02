const apiBase=()=>String(window.RUTINAS_GYM_API_BASE||'/api').replace(/\/$/,'');
const sessionKey='rutinas_gym_session';
export async function api(path,{method='GET',body}={}){
  let response;
  try{
    const token=sessionStorage.getItem(sessionKey);
    const headers={'Content-Type':'application/json','X-Requested-With':'RutinasGym'};
    if(token)headers.Authorization=`Bearer ${token}`;
    response=await fetch(`${apiBase()}${path}`,{method,credentials:'include',headers,...(body===undefined?{}:{body:JSON.stringify(body)})});
  }catch{throw new Error('No se pudo conectar con el servidor. Revisa la configuración de la API.');}
  const contentType=response.headers.get('content-type')||'';
  if(!contentType.includes('application/json'))throw new Error('El servidor de RutinasGym no respondió correctamente. Revisa la conexión de la API.');
  const data=await response.json().catch(()=>({}));
  if(path==='/auth/me'&&(response.status===401||response.status===403))sessionStorage.removeItem(sessionKey);
  if(!response.ok)throw new Error(data.error||`Error del servidor (${response.status}).`);
  if(path==='/auth/login'&&data.token)sessionStorage.setItem(sessionKey,data.token);
  if(path==='/auth/logout')sessionStorage.removeItem(sessionKey);
  return data;
}
