"""Actual local FFmpeg containers/tracks; extractor/network tests below are simulated."""
import hashlib
import json
import math
import struct
import socket
import subprocess
import unittest
from unittest.mock import patch
import uuid
import wave

from test_service import server
from media_errors import MediaError
from media_worker import resolve
from sources import normalize_url


class MediaFormatsTest(unittest.TestCase):
    def new_source(self, suffix=""):
        identity = uuid.uuid4().hex
        folder = server.DATA / identity; folder.mkdir()
        server.put({"id": identity, "kind": "file", "title": "Original test" + suffix, "status": "preparing", "stage": "preparing"}, "source")
        return identity, folder

    def encode(self, path, options):
        subprocess.run([server.ffmpeg(), "-nostdin", "-v", "error", *options, "-threads", "2", "-y", str(path)], check=True, capture_output=True, timeout=60)

    def test_real_video_and_audio_containers_ignore_filename_extension(self):
        audio = ["-f", "lavfi", "-i", "sine=frequency=261.63:duration=1.2"]
        video = ["-f", "lavfi", "-i", "color=c=black:s=32x32:d=1.2:r=5", *audio, "-map", "0:v:0", "-map", "1:a:0", "-shortest"]
        cases = {
            "wav": [*audio, "-c:a", "pcm_s16le", "-f", "wav"],
            "mp3": [*audio, "-c:a", "libmp3lame", "-f", "mp3"],
            "flac": [*audio, "-c:a", "flac", "-f", "flac"],
            "m4a": [*audio, "-c:a", "aac", "-f", "ipod"],
            "aac": [*audio, "-c:a", "aac", "-f", "adts"],
            "ogg-vorbis": [*audio, "-c:a", "libvorbis", "-f", "ogg"],
            "ogg-opus": [*audio, "-c:a", "libopus", "-f", "ogg"],
            "aiff": [*audio, "-c:a", "pcm_s16be", "-f", "aiff"],
            "mp4-aac": [*video, "-c:v", "mpeg4", "-c:a", "aac", "-f", "mp4"],
            "mov-pcm": [*video, "-c:v", "mpeg4", "-c:a", "pcm_s16le", "-f", "mov"],
            "mkv-flac": [*video, "-c:v", "mpeg4", "-c:a", "flac", "-f", "matroska"],
            "avi-pcm": [*video, "-c:v", "mpeg4", "-c:a", "pcm_s16le", "-f", "avi"],
            "webm-opus": [*video, "-c:v", "libvpx", "-deadline", "realtime", "-c:a", "libopus", "-f", "webm"],
        }
        for name, args in cases.items():
            with self.subTest(container=name):
                identity, folder = self.new_source(".unusual-extension")
                self.encode(folder / "input", args)
                server.prepare_source(identity)
                source = server.get(identity, "source")
                self.assertEqual(source["status"], "ready", source)
                self.assertGreater(source["duration"], 1)
                self.assertEqual(len(source["audioTracks"]), 1)
                self.assertTrue(source["inspectionValidated"])
                self.assertEqual(source["hasVideo"], name in {"mp4-aac", "mov-pcm", "mkv-flac", "avi-pcm", "webm-opus"})

    def test_multiple_tracks_waits_then_extracts_exact_selected_track(self):
        identity, folder = self.new_source(".mkv")
        self.encode(folder / "input", ["-f", "lavfi", "-i", "sine=frequency=261.63:duration=4", "-f", "lavfi", "-i", "sine=frequency=523.25:duration=4",
                                      "-map", "0:a", "-map", "1:a", "-c:a", "pcm_s16le", "-metadata:s:a:0", "title=Do4", "-metadata:s:a:1", "title=Do5", "-f", "matroska"])
        original = hashlib.sha256((folder / "input").read_bytes()).hexdigest()
        server.prepare_source(identity)
        source = server.get(identity, "source")
        self.assertEqual(source["status"], "awaiting_selection", source)
        self.assertEqual([t["title"] for t in source["audioTracks"]], ["Do4", "Do5"])
        self.assertFalse((folder / "audio.wav").exists())
        with patch.object(server.ACQUISITIONS, "submit"):
            for invalid in [55, -1, True, "1", 1.5]:
                with self.assertRaises(MediaError): server.source_action(identity, "acquire", {"start": 1, "end": 3, "trackIndex": invalid})
            for start, end in [(float('nan'), 2), (0, float('inf')), (-1, 2), (2, 2), (0, 500)]:
                with self.assertRaises(MediaError): server.source_action(identity, "acquire", {"start": start, "end": end, "trackIndex": 1})
            server.source_action(identity, "acquire", {"start": 1, "end": 3, "trackIndex": 1})
        server.prepare_source(identity)
        ready = server.get(identity, "source")
        self.assertEqual(ready["status"], "ready", ready)
        self.assertEqual(ready["selectedTrackIndex"], 1)
        self.assertEqual(ready["offset"], 1)
        self.assertAlmostEqual(ready["duration"], 2, places=2)
        self.assertEqual(hashlib.sha256((folder / "input").read_bytes()).hexdigest(), original)
        with wave.open(str(folder / "audio.wav")) as audio:
            rate=audio.getframerate();values=struct.unpack('<'+'h'*audio.getnframes(),audio.readframes(audio.getnframes()))
        crossings=sum(a <= 0 < b for a,b in zip(values,values[1:]))
        self.assertAlmostEqual(crossings / (len(values)/rate), 523.25, delta=2)

    def test_long_local_source_decodes_selected_fragment_and_retains_original(self):
        identity, folder = self.new_source(".flac")
        self.encode(folder / "input", ["-f", "lavfi", "-i", "sine=frequency=261.63:duration=610:sample_rate=8000", "-c:a", "flac", "-f", "flac"])
        original = hashlib.sha256((folder / "input").read_bytes()).hexdigest()
        server.prepare_source(identity)
        self.assertEqual(server.get(identity,"source")["status"], "awaiting_selection")
        self.assertFalse((folder / "audio.wav").exists())
        with patch.object(server.ACQUISITIONS,"submit"):
            server.source_action(identity, "acquire", {"start":605,"end":609,"trackIndex":0})
        server.prepare_source(identity)
        source=server.get(identity,"source")
        self.assertEqual(source["status"],"ready",source)
        self.assertEqual(source["originalDuration"],610)
        self.assertEqual(source["offset"],605)
        self.assertAlmostEqual(source["duration"],4,places=2)
        self.assertEqual(hashlib.sha256((folder/"input").read_bytes()).hexdigest(),original)
        with patch.object(server.POOL,"submit"):
            job=server.create_job({"sourceId":identity,"start":0,"end":4})
        self.assertEqual(job["source"]["offset"],605)

    def test_manifests_never_reach_ffprobe_or_load_subresources(self):
        for payload in [b'#EXTM3U\nhttp://127.0.0.1/secret',b'<MPD><BaseURL>http://169.254.169.254/</BaseURL></MPD>',b'ffconcat version 1.0\nfile /etc/passwd',b'[playlist]\nFile1=http://localhost/private']:
            identity, folder=self.new_source();(folder/'input').write_bytes(payload)
            with patch.object(server,'run_child') as child:
                server.prepare_source(identity)
                child.assert_not_called()
            self.assertEqual(server.get(identity,'source')['errorCode'],'NOT_AUDIO')

    def test_manifest_obfuscation_still_cannot_enable_a_demuxer_or_local_subresource(self):
        # Bypass the friendly signature check; the actual FFprobe format/protocol
        # allowlist must still reject the document before reading its references.
        for payload in [b'\xef\xbb\xbf#EXTM3U\n#EXTINF:4,\nfile:///etc/passwd\n',
                        b' ' * 300 + b'<MPD><BaseURL>http://169.254.169.254/</BaseURL></MPD>']:
            identity, folder = self.new_source(); (folder / 'input').write_bytes(payload)
            server.prepare_source(identity)
            source = server.get(identity, 'source')
            self.assertEqual(source['status'], 'failed')
            self.assertIn(source['errorCode'], {'UNSUPPORTED_FORMAT', 'INVALID_AUDIO'})
            self.assertFalse((folder / 'audio.wav').exists())

    def test_corrupt_and_video_without_audio_have_specific_errors(self):
        identity,folder=self.new_source();(folder/'input').write_bytes(b'corrupt data')
        server.prepare_source(identity)
        self.assertEqual(server.get(identity,'source')['errorCode'],'INVALID_AUDIO')
        identity,folder=self.new_source()
        self.encode(folder/'input',['-f','lavfi','-i','color=c=black:s=16x16:d=1','-an','-c:v','mpeg4','-f','mp4'])
        server.prepare_source(identity)
        self.assertEqual(server.get(identity,'source')['errorCode'],'NO_AUDIO_TRACK')


class PlatformBoundaryTest(unittest.TestCase):
    def test_explicit_platform_routes_are_single_items(self):
        self.assertEqual(normalize_url('https://vimeo.com/12345')['platform'],'vimeo')
        self.assertEqual(normalize_url('https://player.vimeo.com/video/12345')['platform'],'vimeo')
        self.assertEqual(normalize_url('https://soundcloud.com/artist/composition')['platform'],'soundcloud')
        for url in ['https://vimeo.com/album/123','https://soundcloud.com/artist/sets/album','https://soundcloud.com/artist/sets']:
            with self.assertRaises(ValueError): normalize_url(url)
        with patch.object(server.ACQUISITIONS,'submit'):
            with self.assertRaisesRegex(ValueError,'Plataforma no configurada'): server.create_source({'url':'https://example.org/page','sourceType':'platform'})
            with self.assertRaisesRegex(ValueError,'entrada Enlace'): server.create_source({'url':'https://vimeo.com/12345','sourceType':'direct'})

    def test_platform_metadata_guards_subresource_dns_and_redirect_destinations(self):
        import yt_dlp
        calls = []
        original = socket.getaddrinfo
        def addresses(host, *args, **kwargs):
            calls.append(host)
            return [(socket.AF_INET, socket.SOCK_STREAM, 6, '', ('1.1.1.1' if host == 'vimeo.com' else '169.254.169.254', 443))]
        def metadata(*args, **kwargs):
            socket.getaddrinfo('vimeo.com', 443)
            # Simulates a metadata redirect or a manifest/config subresource.
            socket.getaddrinfo('untrusted-subresource.example.org', 443)
        with patch('socket.getaddrinfo', addresses), patch.object(yt_dlp.YoutubeDL, 'extract_info', metadata):
            with self.assertRaises(MediaError) as result:
                resolve('https://vimeo.com/12345')
            self.assertEqual(result.exception.code, 'UNSAFE_URL')
            self.assertEqual(calls, ['vimeo.com', 'untrusted-subresource.example.org'])
            self.assertIs(socket.getaddrinfo, addresses)
        self.assertIs(socket.getaddrinfo, original)

    def test_platform_metadata_only_selects_configured_extractor_no_generic(self):
        import yt_dlp
        info={'_type':'video','id':'12345','title':'Public fixture','duration':4,'url':'https://cdn.example.org/a.mp4','protocol':'https','ext':'mp4','acodec':'aac','availability':'public'}
        extractors=[]
        original=yt_dlp.YoutubeDL.add_info_extractor
        def add(ydl,ie):extractors.append(type(ie).__name__);return original(ydl,ie)
        for url,expected in [('https://vimeo.com/12345','VimeoIE'),('https://soundcloud.com/artist/song','SoundcloudIE')]:
            extractors.clear()
            with patch.object(yt_dlp.YoutubeDL,'extract_info',return_value=info),patch.object(yt_dlp.YoutubeDL,'add_info_extractor',add):
                metadata,media,_=resolve(url)
            self.assertEqual(extractors,[expected]);self.assertEqual(media,info['url']);self.assertEqual(metadata['access'],'metadata-resolved')
        for protocol in ['m3u8_native','http_dash_segments']:
            with patch.object(yt_dlp.YoutubeDL,'extract_info',return_value={**info,'protocol':protocol}),self.assertRaises(MediaError) as result:resolve('https://vimeo.com/12345')
            self.assertEqual(result.exception.code,'UNSUPPORTED_FORMAT')


if __name__=='__main__':unittest.main()
