"""Opt-in real network acquisition of a four-second CC BY Blender film fragment.

This is a provider acquisition check, not a claim of piano-transcription quality.
Run with --network; never part of the offline/unit suite.
"""
import argparse
import datetime
import json
from pathlib import Path
import subprocess
import sys
import time
import wave

from media_errors import classify

ROOT=Path(__file__).resolve().parents[2]
SOURCES={"vimeo":"https://vimeo.com/1084537", "youtube":"https://www.youtube.com/watch?v=YE7VzlLtp-4"}

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--network',action='store_true');args=parser.parse_args()
    if not args.network:parser.error('La prueba de red requiere --network explícito.')
    folder=ROOT/'.local/media-network';folder.mkdir(parents=True,exist_ok=True)
    report={'checkedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'attribution':'(c) copyright 2008, Blender Foundation / www.bigbuckbunny.org',
            'license':'CC BY 3.0','licenseSource':'https://peach.blender.org/about/','modification':'Four-second mono audio fragment for acquisition validation; media stays local.',
            'platformResults':[], 'renderTested':False, 'transcriptionClaim':False}
    for platform,url in SOURCES.items():
        started=time.monotonic();destination=folder/(platform+'-fragment.wav')
        try:
            result=subprocess.run([sys.executable,str(ROOT/'services/audio/media_worker.py'),'acquire',url,str(destination),'0','4'],capture_output=True,timeout=245)
            if result.returncode:
                error=json.loads(result.stderr.decode().splitlines()[-1]);value={'platform':platform,'source':url,'status':'unavailable','errorCode':error['code'],'message':error['message'],'diagnostic':error.get('diagnostic')}
            else:
                metadata=json.loads(result.stdout)
                with wave.open(str(destination)) as audio:duration=audio.getnframes()/audio.getframerate()
                if abs(duration-4)>.5:raise ValueError('Acquired fragment is incomplete')
                value={'platform':platform,'source':url,'status':'audio-acquired','duration':duration,'downloadedBytes':metadata['downloadedBytes'],'format':metadata['sourceFormat']}
        except Exception as error:
            failure=classify(error,phase='validation');value={'platform':platform,'source':url,'status':'unavailable','errorCode':failure.code,'message':str(failure),'diagnostic':failure.diagnostic}
        value['elapsedSeconds']=round(time.monotonic()-started,2);report['platformResults'].append(value);print(json.dumps(value,ensure_ascii=False),flush=True)
    (folder/'network-check.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n')
    print('Saved .local/media-network/network-check.json; failed sources are evidence, not successful downloads.')

if __name__=='__main__':main()
