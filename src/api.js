const apiBase=()=>String(window.RUTINAS_GYM_API_BASE||'/api').replace(/\/$/,'');
export async function api(path,{method='GET',body}={}){
  let response;
  try{
    response=await fetch(`${apiBase()}${path}`,{method,credentials:'include',headers:{'Content-Type':'application/json','X-Requested-With':'RutinasGym'},...(body===undefined?{}:{body:JSON.stringify(body)})});
  }catch{throw new Error('No se pudo conectar con el servidor. Revisa la configuración de la API.');}
  const contentType=response.headers.get('content-type')||'';
  if(!contentType.includes('application/json'))throw new Error('El servidor de RutinasGym no respondió correctamente. Revisa la conexión de la API.');
  const data=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(data.error||`Error del servidor (${response.status}).`);
  return data;
}
