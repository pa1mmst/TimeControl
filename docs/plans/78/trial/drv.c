// Minimal tinyasr driver for the #78 trial: one JSON line per wav (16 kHz mono s16).
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <sys/resource.h>
#include "tinyasr.h"
static double now(void){struct timespec t;clock_gettime(CLOCK_MONOTONIC,&t);return t.tv_sec+t.tv_nsec*1e-9;}
static float *wav(const char *p,size_t *n){FILE*f=fopen(p,"rb");if(!f){perror(p);exit(1);}unsigned char h[12];
  if(fread(h,1,12,f)!=12)exit(1);
  for(;;){char id[4];unsigned len;if(fread(id,1,4,f)!=4||fread(&len,1,4,f)!=4)exit(1);
    if(!memcmp(id,"data",4)){short*s=malloc(len);size_t got=fread(s,2,len/2,f);float*x=malloc(got*sizeof*x);
      for(size_t i=0;i<got;i++)x[i]=s[i]/32768.f;free(s);fclose(f);*n=got;return x;}
    fseek(f,len+(len&1),SEEK_CUR);}}
static void drain(tinyasr_file*tf,int*first){const char*j;while((j=tinyasr_file_next(tf))){if(!*first)printf(",");*first=0;fputs(j,stdout);}}
int main(int argc,char**argv){ // model vad lang threads context|- wav...
  char err[512]="";double t0=now();
  tinyasr_models*m=tinyasr_load_file(argv[1],argv[2],err,sizeof err);
  if(!m){fprintf(stderr,"%s\n",err);return 1;}
  tinyasr_set_threads(m,atoi(argv[4]));
  fprintf(stderr,"load %.2f s, version %u\n",now()-t0,tinyasr_version());
  for(int i=6;i<argc;i++){size_t n;float*x=wav(argv[i],&n);double t=now();
    tinyasr_file*tf=tinyasr_file_new(m,argv[3],4,err,sizeof err);
    if(!tf){fprintf(stderr,"%s\n",err);return 1;}
    if(strcmp(argv[5],"-"))tinyasr_file_set_context(tf,argv[5],NULL,NULL,0);
    printf("{\"file\":\"%s\",\"audio\":%.2f,\"pieces\":[",argv[i],n/16000.0);int first=1;
    tinyasr_file_push(tf,x,n);drain(tf,&first);tinyasr_file_finish(tf);drain(tf,&first);
    printf("],\"seconds\":%.3f}\n",now()-t);tinyasr_file_free(tf);free(x);}
  struct rusage r;getrusage(RUSAGE_SELF,&r);fprintf(stderr,"peak_rss_mb %.0f\n",r.ru_maxrss/1024.0);
  return 0;}
